import { z } from 'zod';
import type { ReadyCard } from '@myvocab/core';
import {
  cardLabelsSchema,
  dirSchema as dir,
  intIdSchema,
  langCodeSchema as langCode,
  topicRefSchema,
  uuidSchema,
} from './common';
import { sessionUserSchema } from './me';

/** Playable cards for one direction (D-064): all topics, the sample set, saved cards, each topic. */
export const practiceCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  sample: z.number().int().nonnegative(),
  /** The learner's saved cards in this direction, known ones included (signed-in only). */
  saved: z.number().int().nonnegative().nullable(),
  topics: z.record(z.string(), z.number().int().nonnegative()),
});
export type PracticeCounts = z.infer<typeof practiceCountsSchema>;

/** A direction's languages, in query strings. */
export const directionQuerySchema = z
  .object({ langSource: langCode.optional(), langTarget: langCode.optional() })
  .strict();

/** GET /api/practices/counts: both languages required. */
export const countsQuerySchema = z.object({ langSource: langCode, langTarget: langCode }).strict();

/** GET /api/home: everything the home page needs, in one response (PRD §12.1). */
export const homeResponseSchema = z.object({
  languages: z.array(
    z.object({
      code: langCode,
      name: z.string(),
      nativeName: z.string(),
      /** Its name in the Hebrew UI (D-280). */
      nameHe: z.string(),
      dir,
      /** The card's labels in this language, English where it has none (D-229). */
      labels: cardLabelsSchema,
    }),
  ),
  /** What can be practised, in the order to show (D-259): translations, then same-language ones. */
  directions: z.array(z.object({ langSource: langCode, langTarget: langCode })),
  topics: z.array(topicRefSchema.extend({ slug: z.string() })),
  defaults: z.object({
    langSource: langCode,
    langTarget: langCode,
    topicId: z.number().int().nullable(),
    size: z.number().int(),
  }),
  sizeOptions: z.array(z.number().int()),
  guest: z.object({ enabled: z.boolean(), practiceSize: z.number().int() }),
  /** Seconds before the break between rounds continues by itself; 0 = never (D-068). */
  continueSeconds: z.number().int(),
  /** Seconds before Next moves on by itself after "I don't know"; 0 = never (D-069). */
  nextSeconds: z.number().int(),
  /** Minutes idle before the knock, repeated as often; 0 = never (D-138). */
  knockMinutes: z.number().int(),
  /** Minutes idle before the practice ends and goes Home (D-138). */
  idleExitMinutes: z.number().int(),
  maintenance: z.object({ enabled: z.boolean(), message: z.string() }),
  turnstileSiteKey: z.string(),
  saved: z.object({ enabled: z.boolean() }),
  user: sessionUserSchema.nullable(),
  /** Accounts that are not admins and not banned; shown from `showFrom` on (D-036, D-082). */
  registeredUsers: z.object({ count: z.number().int().nonnegative(), showFrom: z.number().int() }),
  /** The counts for the requested direction (the default one when none is given). */
  direction: z.object({ langSource: langCode, langTarget: langCode }),
  counts: practiceCountsSchema,
});
export type HomeResponse = z.infer<typeof homeResponseSchema>;

/** What to practise: all topics, one topic, or the learner's saved cards. */
export const practiceSelectionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }).strict(),
  z.object({ kind: z.literal('topic'), topicId: intIdSchema }).strict(),
  z.object({ kind: z.literal('saved') }).strict(),
]);
export type PracticeSelectionInput = z.infer<typeof practiceSelectionSchema>;

/** Body of POST /api/practices. */
export const startPracticeRequestSchema = z
  .object({
    langSource: langCode,
    langTarget: langCode,
    selection: practiceSelectionSchema,
    size: z.number().int().positive().max(1000).optional(),
    /** Only the sample set (D-038): forced for guests; admins may ask for it. */
    sample: z.boolean().optional(),
    turnstileToken: z.string().min(1).max(4096).optional(),
  })
  .strict();
export type StartPracticeRequest = z.infer<typeof startPracticeRequestSchema>;

/** One card as rendered by the browser (mirrors `ReadyCard` in @myvocab/core) + its saved state. */
export const readyCardSchema = z.object({
  termId: uuidSchema,
  multipleMeanings: z.boolean(),
  front: z.object({ text: z.string() }),
  back: z.object({
    kind: z.enum(['translation', 'gloss']),
    meanings: z
      .array(z.object({ translations: z.array(z.string()), gloss: z.string().nullable() }))
      .min(1),
    literal: z.array(z.string()),
    literalSameAsTranslation: z.boolean(),
  }),
  extras: z.array(z.object({ hints: z.array(z.string()), synonyms: z.array(z.string()) })),
}) satisfies z.ZodType<ReadyCard>;

export const practiceCardSchema = readyCardSchema.extend({
  /** Signed-in learners only: the card is already saved. */
  saved: z.boolean().optional(),
});
export type PracticeCard = z.infer<typeof practiceCardSchema>;

/** A practice's direction, sent once with its cards. */
export const cardDirectionSchema = z.object({
  langSource: langCode,
  langTarget: langCode,
  sourceDir: dir,
  targetDir: dir,
});

export const startPracticeResponseSchema = z.object({
  requested: z.number().int(),
  returned: z.number().int(),
  direction: cardDirectionSchema,
  /** Signed-in learners: the signed list of served cards, sent back with the progress (§14.3). */
  practiceToken: z.string().nullable(),
  cards: z.array(practiceCardSchema),
});
export type StartPracticeResponse = z.infer<typeof startPracticeResponseSchema>;

/** Most entries one progress request can carry (more than any practice serves). */
export const PROGRESS_MAX = 1000;

/**
 * POST /api/me/practice-progress: the practice's known marks and saves, in one request (sent at the
 * summary, Home → Yes, the app hidden or the idle exit). `unknown` takes back marks an earlier
 * request of the same practice sent (the app was hidden, then a Know was changed, FR-L53); it
 * defaults to empty.
 */
export const practiceProgressRequestSchema = z
  .object({
    practiceToken: z.string().min(1).max(200_000),
    known: z
      .array(
        z
          .object({
            termId: uuidSchema,
            langTarget: langCode,
            round: z.number().int().min(1).max(10_000),
          })
          .strict(),
      )
      .max(PROGRESS_MAX),
    saved: z
      .array(z.object({ termId: uuidSchema, langTarget: langCode, saved: z.boolean() }).strict())
      .max(PROGRESS_MAX),
    unknown: z
      .array(z.object({ termId: uuidSchema, langTarget: langCode }).strict())
      .max(PROGRESS_MAX)
      .default([]),
  })
  .strict();
/** What a client sends (`unknown` may be left out). */
export type PracticeProgressRequest = z.input<typeof practiceProgressRequestSchema>;

export const saveResultSchema = z.enum([
  'saved',
  'removed',
  'paused',
  'limit',
  'daily_cap',
  'ignored',
]);
export type SaveResult = z.infer<typeof saveResultSchema>;

export const practiceProgressResponseSchema = z.object({
  /** Known marks written (new ones; marks that already existed count as kept, not written). */
  known: z.number().int().nonnegative(),
  /** Known marks taken back (`unknown`). */
  unknown: z.number().int().nonnegative(),
  saved: z.array(z.object({ termId: uuidSchema, langTarget: langCode, result: saveResultSchema })),
  /** The learner's saved-cards limit, for the limit message. */
  savedLimit: z.number().int(),
});
export type PracticeProgressResponse = z.infer<typeof practiceProgressResponseSchema>;
