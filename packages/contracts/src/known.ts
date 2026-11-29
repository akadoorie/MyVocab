import { z } from 'zod';
import { dirSchema, intIdSchema, langCodeSchema, topicRefSchema, uuidSchema } from './common';
import { readyCardSchema } from './practices';

/** Known terms (PRD §6.4–6.5, §12.3). */
export const KNOWN_RESTORE_MAX = 500;
export const KNOWN_PAGE_SIZE = 50;

/** DELETE /api/me/known/:termId?langTarget=he (one direction, D-028). */
export const termParamSchema = z.object({ termId: uuidSchema });
export const langTargetQuerySchema = z.object({ langTarget: langCodeSchema }).strict();
export const deleteKnownResponseSchema = z.object({ removed: z.number().int().nonnegative() });

const searchText = z.string().trim().max(100);

/** The filters of "My known terms" and "My saved cards" (FR-L61, FR-L84). */
export const termListFilterSchema = z
  .object({
    q: searchText.optional(),
    lang: langCodeSchema.optional(),
    /** The direction's target language (D-028); with `lang`, one direction. */
    langTarget: langCodeSchema.optional(),
    topicId: intIdSchema.optional(),
  })
  .strict();
export type TermListFilter = z.infer<typeof termListFilterSchema>;

/** One row of "My known terms": a term in one direction (D-028). */
export const termDirectionSchema = z
  .object({ termId: uuidSchema, langTarget: langCodeSchema })
  .strict();
export type TermDirection = z.infer<typeof termDirectionSchema>;

/** POST /api/me/known/restore (FR-L62): by rows (term + direction) or by filter. */
export const restoreKnownRequestSchema = z.union([
  z.object({ marks: z.array(termDirectionSchema).min(1).max(KNOWN_RESTORE_MAX) }).strict(),
  z.object({ filter: termListFilterSchema }).strict(),
]);
export type RestoreKnownRequest = z.infer<typeof restoreKnownRequestSchema>;
export const restoreKnownResponseSchema = z.object({ restored: z.number().int().nonnegative() });

export const termListSortSchema = z.enum(['newest', 'oldest', 'az']);
export type TermListSort = z.infer<typeof termListSortSchema>;

/** GET /api/me/known and GET /api/me/saved query. */
export const termListQuerySchema = z
  .object({
    q: searchText.optional(),
    lang: langCodeSchema.optional(),
    langTarget: langCodeSchema.optional(),
    topicId: z.coerce.number().int().positive().optional(),
    sort: termListSortSchema.default('newest'),
    cursor: z.string().min(1).max(600).optional(),
  })
  .strict();
export type TermListQuery = z.input<typeof termListQuerySchema>;

/** The shared part of a known-terms or saved-cards row: the term in a direction and its card. */
const termRowBase = z.object({
  termId: uuidSchema,
  text: z.string(),
  lang: langCodeSchema,
  dir: dirSchema,
  langTarget: langCodeSchema,
  targetDir: dirSchema,
  /** The ready card in this direction, or null while it is being rebuilt or no longer playable. */
  card: readyCardSchema.nullable(),
  topics: z.array(topicRefSchema),
});

/** One row of "My known terms" (FR-L60). */
export const knownTermSchema = termRowBase.extend({
  knownAt: z.number().int(),
  knownInRound: z.number().int().min(1),
});
export type KnownTerm = z.infer<typeof knownTermSchema>;

export const knownListResponseSchema = z.object({
  terms: z.array(knownTermSchema),
  nextCursor: z.string().nullable(),
  /** Total matching the filters; only on the first page (no cursor). */
  total: z.number().int().nonnegative().nullable(),
});
export type KnownListResponse = z.infer<typeof knownListResponseSchema>;

export { termRowBase };
