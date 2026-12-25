import { STORAGE_GROUPS } from '@myvocab/core';
import { z } from 'zod';
import {
  cardLabelsDraftSchema,
  cardLabelsInputSchema,
  dirSchema,
  intIdSchema,
  langCodeSchema,
  topicRefSchema,
  uuidSchema,
} from './common';
import { readyCardSchema } from './practices';

/**
 * Admin API contracts (PRD §12.4). Content limits (lengths, list sizes, duplicates, own language)
 * are enforced by the shared core term validation; these schemas whitelist fields and cap raw sizes.
 */

export const ADMIN_PAGE_SIZE = 50;
/** Terms per bulk-topics request (the page sends larger selections in parts). */
export const BULK_TOPICS_MAX = 200;

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const rawText = z.string().max(2000);
const rawEntries = z.array(rawText).max(100);
const rawLiteral = z.record(langCodeSchema, rawEntries);
const rawLangList = z.array(langCodeSchema).max(50);

// ---------------------------------------------------------------------------------------------
// Terms and meanings
// ---------------------------------------------------------------------------------------------

/**
 * A new meaning with its content, saved in one step: New term's first meaning, and a meaning added
 * in the editor (D-148).
 */
export const newMeaningSchema = z
  .object({
    glosses: z.record(langCodeSchema, rawText).optional(),
    /**
     * Terms per language: translations, and synonyms in the term's own language. Existing ones are
     * linked, missing ones created (Card: No).
     */
    translations: z.record(langCodeSchema, z.array(rawText).max(10)).optional(),
    /** The term's own lists in this meaning. */
    hints: rawEntries.optional(),
    otherSynonyms: rawEntries.optional(),
  })
  .strict();
export type NewMeaning = z.infer<typeof newMeaningSchema>;

/** POST /api/admin/terms: New term, with an optional first meaning (FR-A11). */
export const adminTermCreateSchema = z
  .object({
    lang: langCodeSchema,
    text: rawText,
    isCard: z.boolean().optional(),
    /** In the sample set guests play (D-038); new terms default to false. */
    inSampleSet: z.boolean().optional(),
    topicIds: z.array(intIdSchema).max(100).optional(),
    literal: rawLiteral.optional(),
    literalSameAsTranslation: rawLangList.optional(),
    firstMeaning: newMeaningSchema.optional(),
    /** Made from this quick term (D-274): it is deleted in the same batch as the new term. */
    quickTermId: uuidSchema.optional(),
  })
  .strict();
export type AdminTermCreate = z.infer<typeof adminTermCreateSchema>;

/** PATCH /api/admin/terms/:id. `lang` is not accepted (fixed after creation). */
export const adminTermPatchSchema = z
  .object({
    version: z.number().int().positive(),
    text: rawText.optional(),
    isCard: z.boolean().optional(),
    inSampleSet: z.boolean().optional(),
    topicIds: z.array(intIdSchema).max(100).optional(),
    literal: rawLiteral.optional(),
    literalSameAsTranslation: rawLangList.optional(),
  })
  .strict();
export type AdminTermPatch = z.infer<typeof adminTermPatchSchema>;

/**
 * One of the term's meanings in a save (PUT /api/admin/terms/:id), by its place in the list:
 * - a meaning the term has (`meaningId`, with the version it was edited at): only what changed. A
 *   meaning is shared with other terms, so its terms come as additions and removals, never as a
 *   full list: a term that joined it meanwhile stays;
 * - `join`: an existing meaning the term joins;
 * - `new`: a new meaning with its content.
 */
export const termMeaningSaveSchema = z.union([
  z
    .object({
      meaningId: uuidSchema,
      version: z.number().int().positive(),
      /** Glosses per language (null or empty removes one). */
      glosses: z.record(langCodeSchema, rawText.nullable()).optional(),
      /** Found by text, or created (Card: No). */
      addTerms: z
        .array(z.object({ lang: langCodeSchema, text: rawText }).strict())
        .max(100)
        .optional(),
      removeTerms: z.array(uuidSchema).max(100).optional(),
      hints: rawEntries.optional(),
      otherSynonyms: rawEntries.optional(),
    })
    .strict(),
  z
    .object({
      join: uuidSchema,
      hints: rawEntries.optional(),
      otherSynonyms: rawEntries.optional(),
    })
    .strict(),
  z.object({ new: newMeaningSchema }).strict(),
]);
export type TermMeaningSave = z.infer<typeof termMeaningSaveSchema>;

/**
 * PUT /api/admin/terms/:id: everything changed in the term editor, saved in one step or not at all
 * (D-242). `meanings` lists every meaning the term keeps or gets, in order; a meaning it had that
 * is in neither list means the term was changed elsewhere (409).
 */
export const adminTermSaveSchema = adminTermPatchSchema
  .extend({
    meanings: z.array(termMeaningSaveSchema).max(50),
    /** Taken off this term; a meaning no term uses any more is deleted. */
    removeMeanings: z.array(uuidSchema).max(50),
  })
  .strict();
export type AdminTermSave = z.infer<typeof adminTermSaveSchema>;

/**
 * POST /api/admin/terms/:id/meanings: join an existing meaning (`meaningId`), or a new meaning with
 * its content (`meaning`), saved in one step. A new meaning needs a gloss or a term in another
 * language than the term's own, so no empty meaning is saved (D-148).
 */
export const addMeaningSchema = z
  .object({
    meaningId: uuidSchema.optional(),
    meaning: newMeaningSchema.optional(),
  })
  .strict()
  .refine(
    (v) => (v.meaningId === undefined) !== (v.meaning === undefined),
    'Either meaningId or meaning',
  );
export type AddMeaning = z.infer<typeof addMeaningSchema>;
/** PUT /api/admin/terms/:id/meanings/order. */
export const meaningOrderSchema = z
  .object({ meaningIds: z.array(uuidSchema).min(1).max(20) })
  .strict();
/** PATCH /api/admin/terms/:id/meanings/:meaningId: this term's lists in this meaning. */
export const termMeaningPatchSchema = z
  .object({
    /** The term's version (the lists belong to the term in this meaning). */
    version: z.number().int().positive(),
    hints: rawEntries.optional(),
    otherSynonyms: rawEntries.optional(),
  })
  .strict();
/** PATCH /api/admin/meanings/:id: glosses per language (null or empty removes one). */
export const meaningPatchSchema = z
  .object({
    version: z.number().int().positive(),
    glosses: z.record(langCodeSchema, rawText.nullable()),
  })
  .strict();
/** POST /api/admin/meanings/:id/terms: find the term or create it (Card: No), then link it. */
export const addMeaningTermSchema = z.object({ lang: langCodeSchema, text: rawText }).strict();
/** PUT /api/admin/meanings/:id/terms/order: the order of one language's terms on the meaning. */
export const meaningTermsOrderSchema = z
  .object({ lang: langCodeSchema, termIds: z.array(uuidSchema).min(1).max(20) })
  .strict();
/** POST /api/admin/terms/topics (FR-A10a). */
export const bulkTopicsSchema = z
  .object({
    termIds: z.array(uuidSchema).min(1).max(BULK_TOPICS_MAX),
    add: intIdSchema.optional(),
    remove: intIdSchema.optional(),
  })
  .strict()
  .refine((v) => (v.add === undefined) !== (v.remove === undefined), 'Either add or remove');
export const bulkTopicsResponseSchema = z.object({
  changed: z.number().int().nonnegative(),
  unchanged: z.number().int().nonnegative(),
  /** Terms in a topic that can't be combined with the added one (D-046). */
  skipped: z.number().int().nonnegative(),
});
export type BulkTopicsResponse = z.infer<typeof bulkTopicsResponseSchema>;

export const termIssueSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type TermIssueView = z.infer<typeof termIssueSchema>;

const meaningTermSchema = z.object({
  termId: uuidSchema,
  lang: langCodeSchema,
  text: z.string(),
  isCard: z.boolean(),
  awaitingApproval: z.boolean(),
});

/**
 * Another term on a meaning, as the editor has it: with its own hints and other synonyms there, which
 * go when it is taken off the meaning, so the editor asks first (D-287).
 */
const meaningMemberSchema = meaningTermSchema.extend({
  hints: z.array(z.string()),
  otherSynonyms: z.array(z.string()),
});

/** One of a term's meanings, as the editor shows it. */
export const adminMeaningSchema = z.object({
  meaningId: uuidSchema,
  version: z.number().int(),
  glosses: z.record(z.string(), z.string()),
  /** The other terms on the meaning (translations and exact synonyms), in order per language. */
  terms: z.array(meaningMemberSchema),
  hints: z.array(z.string()),
  otherSynonyms: z.array(z.string()),
});
export type AdminMeaning = z.infer<typeof adminMeaningSchema>;

/** The full term (PRD §8.1) as the editor sees it. */
export const adminTermSchema = z.object({
  termId: uuidSchema,
  lang: langCodeSchema,
  text: z.string(),
  isCard: z.boolean(),
  awaitingApproval: z.boolean(),
  inSampleSet: z.boolean(),
  topicIds: z.array(z.number().int()),
  topics: z.array(z.string()),
  literal: z.record(z.string(), z.array(z.string())),
  literalSameAsTranslation: z.array(langCodeSchema),
  meanings: z.array(adminMeaningSchema),
  version: z.number().int(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  /** How many learners saved one of its cards (never who). */
  savedCount: z.number().int(),
  /** Non-blocking issues (FR-A12). */
  warnings: z.array(termIssueSchema),
  /** Every language the term can be played into (inactive ones too, for the preview, D-027). */
  playableTargets: z.array(langCodeSchema),
});
export type AdminTerm = z.infer<typeof adminTermSchema>;

/**
 * A term found by its text, with the meanings another term could join (the "Is it one of these?"
 * guard). `terms`: the other terms on each meaning, so the editor can draw a joined one at once.
 */
export const termMeaningsBriefSchema = meaningTermSchema.extend({
  meanings: z.array(
    z.object({
      meaningId: uuidSchema,
      glosses: z.record(z.string(), z.string()),
      terms: z.array(meaningTermSchema),
    }),
  ),
});
export type TermMeaningsBrief = z.infer<typeof termMeaningsBriefSchema>;

/** The most meanings the Resolve page shows around a term (D-288). */
export const MEANING_GROUP_MAX = 12;

/** A term as the card builder sees it (core's TermData): for the page's card preview. */
const termDataSchema = z.object({
  id: uuidSchema,
  lang: langCodeSchema,
  text: z.string(),
  literal: z.record(z.string(), z.array(z.string())),
  literalSameAsTranslation: z.array(langCodeSchema),
  meanings: z.array(
    z.object({
      meaningId: z.string(),
      glosses: z.record(z.string(), z.string()),
      terms: z.array(z.object({ termId: z.string(), lang: langCodeSchema, text: z.string() })),
      hints: z.array(z.string()),
      otherSynonyms: z.array(z.string()),
    }),
  ),
});

/** A term on a meaning of the group, with its own hints and other synonyms there. */
const groupLinkSchema = z.object({
  termId: uuidSchema,
  hints: z.array(z.string()),
  otherSynonyms: z.array(z.string()),
});
export type GroupLink = z.infer<typeof groupLinkSchema>;

/**
 * GET /api/admin/meanings/around/:termId (D-288): the term's meanings and the meanings of the terms
 * on them, at most MEANING_GROUP_MAX (`total` counts them all). Each meaning's terms are in order
 * per language. `terms` has every term on them, with its version and all its meanings (also those
 * outside the group), so the page can show the cards before and after.
 */
export const meaningGroupSchema = z.object({
  start: z.object({ termId: uuidSchema, lang: langCodeSchema, text: z.string() }),
  meanings: z.array(
    z.object({
      meaningId: uuidSchema,
      version: z.number().int(),
      glosses: z.record(z.string(), z.string()),
      terms: z.array(groupLinkSchema),
    }),
  ),
  terms: z.array(
    z.object({
      termId: uuidSchema,
      lang: langCodeSchema,
      text: z.string(),
      isCard: z.boolean(),
      awaitingApproval: z.boolean(),
      version: z.number().int(),
      data: termDataSchema,
    }),
  ),
  total: z.number().int(),
  /**
   * For the page's notes to match the Meanings list (D-290): by language, the gloss words too
   * common to count, and the warnings marked "Reviewed" (key and fingerprint).
   */
  checks: z.object({
    common: z.record(z.string(), z.array(z.string())),
    reviewed: z.array(z.object({ key: z.string(), fingerprint: z.string() })),
  }),
});
export type MeaningGroup = z.infer<typeof meaningGroupSchema>;

/**
 * PUT /api/admin/meanings/around/:termId (D-288): the group as it should be, saved in one step or
 * not at all. `meanings` lists every meaning of the group (by id, with the version it was read at)
 * and any new ones (`new`: a key of the page's own), each with its glosses (every language it has;
 * one left out is removed) and its terms in order per language, with their lists. A meaning left
 * with no terms is deleted. `termVersions`: every term of the group, at the version it was read.
 */
export const meaningGroupSaveSchema = z
  .object({
    meanings: z
      .array(
        z
          .object({
            meaningId: uuidSchema.optional(),
            version: z.number().int().positive().optional(),
            new: z.string().min(1).max(40).optional(),
            glosses: z.record(langCodeSchema, rawText),
            terms: z
              .array(
                z
                  .object({ termId: uuidSchema, hints: rawEntries, otherSynonyms: rawEntries })
                  .strict(),
              )
              .max(200),
          })
          .strict()
          .refine(
            (m) => (m.meaningId === undefined) !== (m.new === undefined),
            'Either meaningId (with its version) or new',
          )
          .refine((m) => (m.meaningId === undefined) === (m.version === undefined), {
            message: 'A meaning by id needs its version',
          }),
      )
      .max(MEANING_GROUP_MAX * 2),
    termVersions: z.record(uuidSchema, z.number().int().positive()),
  })
  .strict();
export type MeaningGroupSave = z.infer<typeof meaningGroupSaveSchema>;

/** GET /api/admin/meanings (D-289): every meaning, warnings first, 50 at a time. */
export const MEANING_LIST_PAGE = 50;
export const meaningListQuerySchema = z
  .object({
    /** A term's text, a gloss's words, or a meaning's id (whole, or its start). */
    q: z.string().trim().max(200).optional(),
    /** Meanings with a term in this language. */
    lang: langCodeSchema.optional(),
    warnings: z.enum(['only']).optional(),
    sort: z.enum(['warnings', 'recent', 'az']).optional(),
    /** Show the warnings marked "Reviewed" too (D-290), dimmed; they never count as warnings. */
    reviewed: z.literal('show').optional(),
    cursor: z.coerce.number().int().nonnegative().optional(),
  })
  .strict();
export type MeaningListQuery = z.input<typeof meaningListQuerySchema>;
export type MeaningListFilter = z.infer<typeof meaningListQuerySchema>;
/**
 * A warning's key (D-290), the same from either meaning of a pair: what a "Reviewed" mark is for.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const meaningWarningKeySchema = z
  .string()
  .max(120)
  .regex(
    new RegExp(
      `^(?:(?:similar|samePair):${UUID}:${UUID}|crowded:${UUID}:[a-z]{2,3}(?:-[a-z0-9]{2,8})?|oneLanguage:${UUID})$`,
    ),
  );
/** Its key, and whether it is marked "Reviewed" (shown only when asked for). */
const mark = { key: meaningWarningKeySchema, reviewed: z.boolean() };
export const meaningWarningSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('similar'),
    other: uuidSchema,
    lang: langCodeSchema,
    words: z.array(z.string()),
    ...mark,
  }),
  z.object({ kind: z.literal('crowded'), lang: langCodeSchema, count: z.number().int(), ...mark }),
  z.object({ kind: z.literal('oneLanguage'), ...mark }),
  z.object({
    kind: z.literal('samePair'),
    other: uuidSchema,
    termIds: z.tuple([uuidSchema, uuidSchema]),
    ...mark,
  }),
]);
export type MeaningWarningView = z.infer<typeof meaningWarningSchema>;
export const meaningListSchema = z.object({
  meanings: z.array(
    z.object({
      meaningId: uuidSchema,
      updatedAt: z.number().int(),
      /**
       * The term to open the Resolve page from: one whose page shows this meaning and every meaning
       * its warnings name (a term on the meaning between them, when two steps apart); null: none.
       */
      startTermId: uuidSchema.nullable(),
      /** By language (in the languages' order), each in its order on the meaning. */
      terms: z.array(meaningTermSchema),
      glosses: z.record(z.string(), z.string()),
      warnings: z.array(meaningWarningSchema),
    }),
  ),
  /** Meanings that match the filters, and how many of them have warnings. */
  total: z.number().int(),
  withWarnings: z.number().int(),
  nextCursor: z.number().int().nullable(),
});
export type MeaningList = z.infer<typeof meaningListSchema>;

export const adminTermSortSchema = z.enum(['updated', 'created', 'text', 'saved']);
const GAP =
  /^(?:not_playable:[a-z]{2,3}(?:-[a-z0-9]{2,8})?|no_meanings|on_no_card|unused_meaning)$/;

/** GET /api/admin/terms (FR-A10). */
export const adminTermListQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    lang: langCodeSchema.optional(),
    topicId: z.coerce.number().int().positive().optional(),
    isCard: flag.optional(),
    awaitingApproval: flag.optional(),
    inSampleSet: flag.optional(),
    multipleMeanings: flag.optional(),
    /**
     * A gap filter: `not_playable:he`, `no_meanings`, or "Unused data" (D-301): `on_no_card` (on no card
     * in any direction), `unused_meaning` (on some card, with a meaning that shows nowhere).
     */
    gap: z.string().regex(GAP).optional(),
    sort: adminTermSortSchema.default('updated'),
    cursor: z.string().min(1).max(600).optional(),
  })
  .strict();
export type AdminTermListQuery = z.input<typeof adminTermListQuerySchema>;
export type AdminTermListFilter = z.output<typeof adminTermListQuerySchema>;

export const adminTermRowSchema = z.object({
  termId: uuidSchema,
  text: z.string(),
  lang: langCodeSchema,
  dir: dirSchema,
  isCard: z.boolean(),
  awaitingApproval: z.boolean(),
  inSampleSet: z.boolean(),
  multipleMeanings: z.boolean(),
  topics: z.array(topicRefSchema),
  /** Translations per language (terms of that language on its meanings). */
  translationCounts: z.record(z.string(), z.number().int()),
  /** Languages it has a gloss in. */
  glossLangs: z.array(langCodeSchema),
  hintCount: z.number().int(),
  savedCount: z.number().int(),
  updatedAt: z.number().int(),
});
export type AdminTermRow = z.infer<typeof adminTermRowSchema>;

export const adminTermListResponseSchema = z.object({
  terms: z.array(adminTermRowSchema),
  nextCursor: z.string().nullable(),
  /** Total matching the filters; only on the first page (no cursor). */
  total: z.number().int().nullable(),
  pageSize: z.number().int(),
});
export type AdminTermListResponse = z.infer<typeof adminTermListResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Trash (FR-A20–24)
// ---------------------------------------------------------------------------------------------

export const trashTermSchema = z.object({
  termId: uuidSchema,
  text: z.string(),
  lang: langCodeSchema,
  dir: dirSchema,
  deletedAt: z.number().int(),
  deletedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  purgeAt: z.number().int(),
});
export type TrashTerm = z.infer<typeof trashTermSchema>;
export const trashListResponseSchema = z.object({
  terms: z.array(trashTermSchema),
  retentionHours: z.number().int(),
});
export const purgeRequestSchema = z.object({ confirm: z.literal('PURGE') }).strict();

// ---------------------------------------------------------------------------------------------
// Quick terms (D-274)
// ---------------------------------------------------------------------------------------------

/** Quick terms waiting at most (an add beyond it is refused). */
export const QUICK_TERMS_MAX = 500;
/** The longest note on a quick term. */
export const QUICK_TERM_NOTE_MAX = 300;

/** POST /api/admin/quick-terms. The text is checked like a term's text (core validation). */
export const quickTermCreateSchema = z
  .object({
    lang: langCodeSchema,
    text: rawText,
    note: z.string().max(2000).optional(),
  })
  .strict();
export type QuickTermCreate = z.infer<typeof quickTermCreateSchema>;

/** PATCH /api/admin/quick-terms/:id: its text, its note, or both (an empty note removes it). */
export const quickTermUpdateSchema = z
  .object({
    text: rawText.optional(),
    note: z.string().max(2000).optional(),
  })
  .strict()
  .refine((v) => v.text !== undefined || v.note !== undefined, {
    message: 'Nothing to change',
  });
export type QuickTermUpdate = z.infer<typeof quickTermUpdateSchema>;

export const quickTermSchema = z.object({
  id: uuidSchema,
  lang: langCodeSchema,
  dir: dirSchema,
  text: z.string(),
  note: z.string().nullable(),
  createdAt: z.number().int(),
  /** A term with the same letters in that language already exists. */
  existingTerm: z.object({ termId: uuidSchema, text: z.string() }).nullable(),
});
export type QuickTerm = z.infer<typeof quickTermSchema>;
export const quickTermListSchema = z.object({ quickTerms: z.array(quickTermSchema) });
export type QuickTermList = z.infer<typeof quickTermListSchema>;

// ---------------------------------------------------------------------------------------------
// Cards to fix (D-281): flagged from a practice (✎ → Flag for later), fixed later in the editor
// ---------------------------------------------------------------------------------------------

/** Cards flagged at most (a new flag beyond it is refused). */
export const CARD_FLAGS_MAX = 500;
/** The longest note on a flagged card. */
export const CARD_FLAG_NOTE_MAX = 300;

/** PUT /api/admin/card-flags/:termId/:langTarget: flags the card, or changes its note. */
export const cardFlagSaveSchema = z.object({ note: z.string().max(2000).optional() }).strict();
export type CardFlagSave = z.infer<typeof cardFlagSaveSchema>;

export const cardFlagParamsSchema = z.object({ termId: uuidSchema, langTarget: langCodeSchema });

/** A flagged card: the term (its text, language and direction), the card's target and the note. */
export const cardFlagSchema = z.object({
  termId: uuidSchema,
  lang: langCodeSchema,
  dir: dirSchema,
  text: z.string(),
  langTarget: langCodeSchema,
  note: z.string().nullable(),
  createdAt: z.number().int(),
});
export type CardFlag = z.infer<typeof cardFlagSchema>;
export const cardFlagListSchema = z.object({ cardFlags: z.array(cardFlagSchema) });
export type CardFlagList = z.infer<typeof cardFlagListSchema>;

/** GET /api/admin/terms/:id/card?langTarget=: the term's ready card now; null when not playable. */
export const adminCardQuerySchema = z.object({ langTarget: langCodeSchema }).strict();
export const adminCardResponseSchema = z.object({ card: readyCardSchema.nullable() });
export type AdminCardResponse = z.infer<typeof adminCardResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Topics (FR-A30), languages (FR-A35)
// ---------------------------------------------------------------------------------------------

export const topicSlugSchema = z
  .string()
  .max(50)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes');
const topicName = z.string().trim().min(1).max(60);
/** The name in the Hebrew UI (D-080); empty = the Hebrew UI shows `name`. */
const topicNameHe = z.string().trim().max(60);

export const adminTopicSchema = z.object({
  id: z.number().int(),
  slug: z.string(),
  name: z.string(),
  nameHe: z.string().nullable(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  termCount: z.number().int(),
  /** A term can't be in this topic and that one together (D-046). */
  excludesTopicId: z.number().int().nullable(),
  /** The built-in "Other": the terms with no other topic; listed last, can't be changed (D-298). */
  builtin: z.boolean(),
});
export type AdminTopic = z.infer<typeof adminTopicSchema>;
export const adminTopicListSchema = z.object({ topics: z.array(adminTopicSchema) });
/** The topics without their counts, which read every term: for the editor and the filters. */
export const adminTopicNameSchema = adminTopicSchema.omit({ termCount: true });
export type AdminTopicName = z.infer<typeof adminTopicNameSchema>;
export const adminTopicNameListSchema = z.object({ topics: z.array(adminTopicNameSchema) });
export const topicCreateSchema = z
  .object({
    slug: topicSlugSchema,
    name: topicName,
    nameHe: topicNameHe.optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const topicPatchSchema = z
  .object({
    slug: topicSlugSchema.optional(),
    name: topicName.optional(),
    nameHe: topicNameHe.optional(),
    isActive: z.boolean().optional(),
    /** null: combinable with every topic (D-046). Kept both ways by the server. */
    excludesTopicId: intIdSchema.nullable().optional(),
  })
  .strict();
export const topicOrderSchema = z.object({ ids: z.array(intIdSchema).min(1).max(500) }).strict();

export const adminLanguageSchema = z.object({
  code: langCodeSchema,
  name: z.string(),
  nativeName: z.string(),
  /** Its name in the Hebrew UI (D-280); '' on one added before it (it can't be turned on so). */
  nameHe: z.string(),
  dir: dirSchema,
  script: z.string(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  /** Its own card labels (D-229); null = the English one is shown. */
  labels: cardLabelsDraftSchema,
});
export type AdminLanguage = z.infer<typeof adminLanguageSchema>;
/** One direction between two languages, active or not (D-259). */
export const adminDirectionSchema = z.object({
  langSource: langCodeSchema,
  langTarget: langCodeSchema,
  /** Learners can practise it, once both languages are active. */
  isOn: z.boolean(),
  /** Cards ready to practise. */
  cards: z.number().int().nonnegative(),
});
export type AdminDirection = z.infer<typeof adminDirectionSchema>;
export const adminLanguageListSchema = z.object({
  languages: z.array(adminLanguageSchema),
  directions: z.array(adminDirectionSchema),
});
export type AdminLanguageList = z.infer<typeof adminLanguageListSchema>;
/** PUT /api/admin/languages/directions: turn one direction on or off (D-259). */
export const directionSwitchSchema = adminDirectionSchema.omit({ cards: true }).strict();
export type DirectionSwitch = z.infer<typeof directionSwitchSchema>;
const languageName = z.string().trim().min(1, 'Required').max(40);
/** ISO 15924, e.g. 'Arab'. The server also checks that Unicode knows it (core isSupportedScript). */
export const scriptCodeSchema = z
  .string()
  .regex(/^[A-Z][a-z]{3}$/, 'Use a 4-letter ISO 15924 script code, e.g. Latn, Hebr, Arab');

/** POST /api/admin/languages (D-027). A new language always starts inactive. */
export const languageCreateSchema = z
  .object({
    code: langCodeSchema,
    name: languageName,
    nativeName: languageName,
    nameHe: languageName,
    dir: dirSchema,
    script: scriptCodeSchema,
    labels: cardLabelsInputSchema.optional(),
  })
  .strict();
export type LanguageCreate = z.infer<typeof languageCreateSchema>;

/**
 * PATCH /api/admin/languages/:code: activate, rename or change its card labels (D-229); the code,
 * direction and script stay.
 */
export const languagePatchSchema = z
  .object({
    isActive: z.boolean().optional(),
    name: languageName.optional(),
    nativeName: languageName.optional(),
    nameHe: languageName.optional(),
    labels: cardLabelsInputSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type LanguagePatch = z.infer<typeof languagePatchSchema>;

// ---------------------------------------------------------------------------------------------
// Users (FR-A40–43)
// ---------------------------------------------------------------------------------------------

export const adminUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  image: z.string().nullable(),
  role: z.enum(['user', 'admin']),
  isOwner: z.boolean(),
  banned: z.boolean(),
  banReason: z.string().nullable(),
  createdAt: z.number().int(),
  /** Day precision: from the latest session refresh (never written per request). */
  lastSeenAt: z.number().int().nullable(),
  /** The user's own saved-cards limit; null = the default setting (FR-A43). */
  savedCardsLimit: z.number().int().nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;
export const adminUserListQuerySchema = z
  .object({ q: z.string().trim().max(100).optional(), cursor: z.string().max(400).optional() })
  .strict();
export const adminUserListResponseSchema = z.object({
  users: z.array(adminUserSchema),
  nextCursor: z.string().nullable(),
});
export const adminUserPatchSchema = z
  .object({
    role: z.enum(['user', 'admin']).optional(),
    banned: z.boolean().optional(),
    banReason: z.string().trim().max(200).optional(),
    savedCardsLimit: z.number().int().min(0).max(10_000).nullable().optional(),
  })
  .strict()
  .refine(
    (v) => v.role !== undefined || v.banned !== undefined || v.savedCardsLimit !== undefined,
    'Nothing to change',
  );
export type AdminUserPatch = z.infer<typeof adminUserPatchSchema>;

// ---------------------------------------------------------------------------------------------
// Audit log (FR-A70) and dashboard (FR-A1)
// ---------------------------------------------------------------------------------------------

export const auditQuerySchema = z
  .object({
    actor: z.string().trim().max(200).optional(),
    action: z.string().trim().max(60).optional(),
    entityType: z.string().trim().max(40).optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    to: z.coerce.number().int().nonnegative().optional(),
    cursor: z.coerce.number().int().positive().optional(),
  })
  .strict();
export type AuditQuery = z.input<typeof auditQuerySchema>;
export const auditEntrySchema = z.object({
  id: z.number().int(),
  createdAt: z.number().int(),
  actorUserId: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  details: z.unknown(),
});
export type AuditEntryView = z.infer<typeof auditEntrySchema>;
export const auditListResponseSchema = z.object({
  entries: z.array(auditEntrySchema),
  nextCursor: z.number().int().nullable(),
});

export const adminStatsSchema = z.object({
  terms: z.object({
    total: z.number().int(),
    byLang: z.array(z.object({ lang: z.string(), count: z.number().int() })),
    notCards: z.number().int(),
    awaitingApproval: z.number().int(),
    multipleMeanings: z.number().int(),
    /** Terms in the sample set (D-038). */
    sampleSet: z.number().int(),
    /** Sample-set cards guests can play, per direction. */
    sampleByDirection: z.array(
      z.object({ langSource: z.string(), langTarget: z.string(), count: z.number().int() }),
    ),
  }),
  /** "Unused data" (D-301): what can never reach a learner. */
  unused: z.object({
    /** Card: Yes, but on no card in any direction. */
    cardsNotDealt: z.number().int(),
    /** Card: No, and on no other term's card either. */
    otherNoCard: z.number().int(),
    /** On some card, with a meaning that shows on none (no gloss, no other language). */
    unusedMeaning: z.number().int(),
    /** Topics no live term uses ("Other" never counts). */
    emptyTopics: z.number().int(),
  }),
  users: z.object({ total: z.number().int(), admins: z.number().int() }),
  trash: z.number().int(),
  limitEvents24h: z.number().int(),
  /** The hourly job's last run (FR-A2): when, and which steps failed; null before the first. */
  hourlyJob: z
    .object({
      startedAt: z.number().int(),
      finishedAt: z.number().int(),
      failed: z.array(z.string()),
    })
    .nullable()
    .default(null),
});
export type AdminStats = z.infer<typeof adminStatsSchema>;

// ---------------------------------------------------------------------------------------------
// Usage (PRD §7.10, FR-A80–A84): the meters, built by @myvocab/core buildUsageReport.

const meterStatusSchema = z.enum(['ok', 'warn', 'danger']);
const usageSplitSchema = z.object({ guest: z.number(), registered: z.number() });
export const usageMeterSchema = z.object({
  id: z.enum(['requests', 'rowsRead', 'rowsWritten', 'dbSize', 'cpu', 'dbTime', 'errors']),
  status: meterStatusSchema,
  value: z.number(),
  limit: z.number().nullable(),
  period: z.enum(['day', 'month', 'now', 'week']),
  percent: z.number().nullable(),
  pacePercent: z.number().nullable(),
  daysTo80: z.number().int().nullable(),
  peak: z.object({ day: z.string(), percent: z.number() }).nullable(),
  extraCost: z.number().nullable(),
  detail: z.record(z.string(), z.number().nullable()),
  /** Guest and registered parts of the value (requests, errors; D-215); the rest is "other". */
  split: usageSplitSchema.nullish(),
  history: z.array(
    z.object({ day: z.string(), value: z.number().nullable(), split: usageSplitSchema.nullish() }),
  ),
});
export type UsageMeterView = z.infer<typeof usageMeterSchema>;
export const adminUsageSchema = z.object({
  plan: z.enum(['free', 'paid']),
  /** false when the analytics token isn't set: only the database size is measured. */
  connected: z.boolean(),
  /** When the numbers were read from Cloudflare (ISO 8601); null when not connected. */
  updatedAt: z.string().nullable(),
  /** Today's numbers couldn't be read from Cloudflare: the stored ones are shown. */
  liveError: z.boolean(),
  meters: z.array(usageMeterSchema),
  headline: usageMeterSchema.shape.id,
  status: meterStatusSchema,
  extraCost: z.number().nullable(),
});
export type AdminUsage = z.infer<typeof adminUsageSchema>;

/** The Usage page's details (D-218): today, or the last 7 days (UTC). */
export const USAGE_DETAIL_RANGES = ['today', '7d'] as const;
export type UsageDetailRange = (typeof USAGE_DETAIL_RANGES)[number];

export const adminUsageDetailsQuerySchema = z
  .object({ range: z.enum(USAGE_DETAIL_RANGES).default('today') })
  .strict();
export type AdminUsageDetailsQuery = z.input<typeof adminUsageDetailsQuerySchema>;

/** The burst limits (PRD §14.3), by the rule's short name. */
export const BURST_RULES = ['practices', 'counts', 'auth', 'import', 'admin', 'me'] as const;
export type BurstRule = (typeof BURST_RULES)[number];

export const adminUsageDetailsSchema = z.object({
  /** false when the analytics token isn't set. */
  connected: z.boolean(),
  /** The app's API calls by route pattern ("GET /api/practices/counts"), most called first. */
  routes: z.array(
    z.object({
      route: z.string(),
      calls: z.number(),
      /** Median and 95th percentile of the time to answer (ms). */
      p50Ms: z.number(),
      p95Ms: z.number(),
    }),
  ),
  /** The database statements that read the most rows (Cloudflare's per-query statistics). */
  queries: z.array(
    z.object({
      /** The SQL text, values bound separately (no content). */
      sql: z.string(),
      calls: z.number(),
      rowsRead: z.number(),
      rowsWritten: z.number(),
      /** Total time in the database (ms). */
      durationMs: z.number(),
    }),
  ),
  /** All rows read in the period, for each query's share. */
  rowsReadTotal: z.number(),
  /** Requests a burst limit refused, per rule (rules with none are left out). */
  burst: z.array(
    z.object({
      rule: z.enum(BURST_RULES),
      guest: z.number(),
      registered: z.number(),
      other: z.number(),
    }),
  ),
  /** Something couldn't be read from Cloudflare just now (the rest is shown). */
  partial: z.boolean(),
});
export type AdminUsageDetails = z.infer<typeof adminUsageDetailsSchema>;

// ---------------------------------------------------------------------------------------------
// Learners (PRD §7.11, FR-A85–A88): counts only, nothing about any one person.

/** The daily learner statistics, in the page's order. */
export const LEARNER_METRICS = [
  'active',
  'signups',
  'practices',
  'cards',
  'guestPractices',
  'known',
  /** Google sign-ins that failed or were refused (cancelled ones included), D-193. */
  'signinFailures',
  /** Guests' bot checks (Turnstile) that failed, D-193. */
  'botcheckFailures',
] as const;
export type LearnerMetric = (typeof LEARNER_METRICS)[number];
/** The statistics counted as app events (Analytics Engine), not from the database. */
export const LEARNER_EVENT_METRICS = ['signinFailures', 'botcheckFailures'] as const;

export const learnerStatSchema = z.object({
  id: z.enum(LEARNER_METRICS),
  today: z.number().int(),
  /** The last 7 days, today included (distinct learners for `active`). */
  week: z.number().int(),
  /** The last 30 days, today included. */
  month: z.number().int(),
  /** The last 30 days, oldest first; null for a day with nothing stored. */
  history: z.array(z.object({ day: z.string(), value: z.number().int().nullable() })),
});
export type LearnerStatView = z.infer<typeof learnerStatSchema>;

const rankedTermSchema = z.object({
  termId: z.string(),
  text: z.string(),
  lang: z.string(),
  /** Learners who marked it known (any direction). */
  known: z.number().int(),
});
export type RankedTermView = z.infer<typeof rankedTermSchema>;

export const adminLearnersSchema = z.object({
  /** Registered accounts now, admins included (as on the Dashboard). */
  registered: z.number().int(),
  stats: z.array(learnerStatSchema),
  mostKnown: z.array(rankedTermSchema),
  /** Cards at least 30 days old known by the fewest learners. */
  fewestKnown: z.array(rankedTermSchema),
  /** The UTC day the two lists were counted; null before the first count. */
  rankedOn: z.string().nullable(),
});
export type AdminLearners = z.infer<typeof adminLearnersSchema>;

// ---------------------------------------------------------------------------------------------
// Backups (PRD §7.12): the backup workflow reports each run (counts only); the page shows them.

/**
 * `content`: the daily snapshot of the content, no personal data. `full`: the daily encrypted
 * backup of everything, learner data included. `restoreTest`: the monthly load of the latest
 * content snapshot into an empty database. How long each is kept: BACKUP_KEPT_DAYS.
 */
export const BACKUP_KINDS = ['content', 'full', 'restoreTest'] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

/**
 * How long the workflow keeps each backup (its artifacts' `retention-days`, BACKUP-POLICY.md,
 * D-271). The Backups page lists the runs of that window: the copies that still exist.
 */
export const BACKUP_KEPT_DAYS = { content: 90, full: 30 } as const;

const count = z.number().int().min(0).max(1_000_000_000);

/**
 * A Cloudflare API token's expiry, as Cloudflare's "verify token" answers it (D-223): the date
 * (ISO 8601, UTC), `never` (no end date), or `inactive` (expired, disabled or refused).
 */
export const tokenExpirySchema = z.union([
  z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/),
  z.literal('never'),
  z.literal('inactive'),
]);
export type TokenExpiry = z.infer<typeof tokenExpirySchema>;

/** What the workflow sends (POST /api/internal/backups): numbers, ids and a status, never content. */
export const backupReportSchema = z
  .object({
    kind: z.enum(BACKUP_KINDS),
    status: z.enum(['ok', 'failed']),
    /** "owner/name" of the repository that ran it, for links to the run and the commit. */
    repo: z
      .string()
      .regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/)
      .optional(),
    /** The GitHub Actions run id. */
    runId: z
      .string()
      .regex(/^\d{1,20}$/)
      .optional(),
    /** The commit holding the snapshot (older content runs, from before D-271). */
    commit: z
      .string()
      .regex(/^[0-9a-f]{7,40}$/)
      .optional(),
    sizeBytes: count.optional(),
    /** Rows per table in the backup. */
    tables: z.record(z.string().regex(/^[a-z_]{1,64}$/), count).optional(),
    /** Content compared with the previous snapshot, by id. */
    changes: z.object({ added: count, edited: count, deleted: count }).strict().optional(),
    /** The expiry of the Cloudflare token the job used (content: D1 read; full: D1 export). */
    tokenExpires: tokenExpirySchema.optional(),
  })
  .strict();
export type BackupReport = z.infer<typeof backupReportSchema>;

export const backupRunSchema = backupReportSchema.omit({ kind: true }).extend({
  /** When the app received the report (ms). */
  at: z.number().int(),
});
export type BackupRunView = z.infer<typeof backupRunSchema>;

const backupKindViewSchema = z.object({
  /** When the last successful run was reported; null before the first. */
  lastSuccess: z.number().int().nullable(),
  last: backupRunSchema.nullable(),
  /** No success for longer than this kind allows (36 hours; the restore test 35 days). */
  stale: z.boolean(),
});
export type BackupKindView = z.infer<typeof backupKindViewSchema>;

export const adminBackupsSchema = z.object({
  /** false when the report secret isn't set: nothing can be reported. */
  configured: z.boolean(),
  status: meterStatusSchema,
  content: backupKindViewSchema.extend({
    /** The content runs of the last BACKUP_KEPT_DAYS.content days, newest first. */
    history: z.array(backupRunSchema),
  }),
  full: backupKindViewSchema.extend({
    /** The full runs of the last BACKUP_KEPT_DAYS.full days, newest first. */
    history: z.array(backupRunSchema),
  }),
  restoreTest: backupKindViewSchema,
  /** Cloudflare's own restore points (D1 Time Travel). */
  timeTravel: z.object({
    retentionDays: z.number().int(),
    /** The oldest restore point (ms). */
    oldest: z.number().int(),
    /** `ok`: Cloudflare confirmed a restore point that old; `unknown`: not connected or not checked. */
    status: z.enum(['ok', 'unknown', 'error']),
  }),
});
export type AdminBackups = z.infer<typeof adminBackupsSchema>;

/**
 * GET /api/admin/backups/live: the content tables' rows now, to compare with the last snapshot.
 * Asked only by the Backups page: each is a count of the whole table, so the admin menu's dot and
 * the Dashboard, which need only the status, don't read them on every load.
 */
export const adminBackupsLiveSchema = z.object({
  live: z.record(z.string(), z.number().int()),
});
export type AdminBackupsLive = z.infer<typeof adminBackupsLiveSchema>;

// ---------------------------------------------------------------------------------------------
// Storage (D-294): the database by type, and the GitHub repositories, against their limits
// ---------------------------------------------------------------------------------------------

const bytes = z.number().min(0).max(1e15);
/** "owner/name". */
const repoNameSchema = z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/);
/** A top folder of a repository, or "." for the files at its top. */
const folderSchema = z.string().regex(/^[\w.-]{1,64}$/);
const MAX_FOLDERS = 50;

/**
 * POST /api/internal/storage: the GitHub figures, measured by the backup workflow once a day.
 * Sizes and counts only, never content.
 */
export const storageReportSchema = z
  .object({
    repos: z
      .array(
        z
          .object({
            repo: repoNameSchema,
            visibility: z.enum(['public', 'private']),
            /** GitHub's size of the repository, all its history included. */
            sizeBytes: bytes,
            /** The files of the default branch now, by top folder. */
            files: z
              .record(folderSchema, bytes)
              .refine((f) => Object.keys(f).length <= MAX_FOLDERS, 'Too many folders')
              .optional(),
            largestFileBytes: bytes.optional(),
            /** Workflow artifacts not yet expired, by kind (a run's number dropped from the name). */
            artifacts: z
              .array(z.object({ kind: z.string().regex(/^[\w.-]{1,100}$/), count, bytes }).strict())
              .max(50)
              .optional(),
            cacheBytes: bytes.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict();
export type StorageReport = z.infer<typeof storageReportSchema>;

/** One figure against its limit (@myvocab/core gauge): amber from 70%, red from 90%. */
const storageGaugeSchema = z.object({
  value: z.number(),
  limit: z.number().nullable(),
  percent: z.number().nullable(),
  status: meterStatusSchema,
});
export type StorageGaugeView = z.infer<typeof storageGaugeSchema>;
/** The change since the oldest day kept in the last 30 (since: "YYYY-MM-DD"); null without one. */
const storageChangeSchema = z.object({ bytes: z.number(), since: z.string() }).nullable();

export const STORAGE_GROUP_IDS = [...STORAGE_GROUPS, 'overhead'] as const;

export const adminStorageSchema = z.object({
  plan: z.enum(['free', 'paid']),
  /** The worst of every gauge on the page. */
  status: meterStatusSchema,
  database: z.object({
    /** The database's size now (Cloudflare's) against the plan's limit; null when unknown. */
    size: storageGaugeSchema.nullable(),
    change: storageChangeSchema,
    /** When the split by type was measured; null before the first time. */
    measuredAt: z.number().int().nullable(),
    /** "Measure now" works again from this time (ms); null: now. */
    measureAgainAt: z.number().int().nullable(),
    /** By type, estimated from the data and indexes of each table; "overhead" is the rest. */
    groups: z.array(
      z.object({
        id: z.enum(STORAGE_GROUP_IDS),
        bytes: z.number(),
        rows: z.number().int().nullable(),
        change: storageChangeSchema,
        tables: z.array(z.object({ name: z.string(), rows: z.number().int(), bytes: z.number() })),
      }),
    ),
  }),
  github: z.object({
    /** When the backup workflow last reported; null before the first report. */
    measuredAt: z.number().int().nullable(),
    /** Not reported for more than 36 hours. */
    stale: z.boolean(),
    repos: z.array(
      z.object({
        repo: z.string(),
        visibility: z.enum(['public', 'private']),
        size: storageGaugeSchema,
        change: storageChangeSchema,
        files: z.array(z.object({ name: z.string(), bytes: z.number() })),
        /** Older versions: the size beyond the files of now; null when the files weren't listed. */
        history: z.number().nullable(),
        largestFile: storageGaugeSchema.nullable(),
        /** null when GitHub didn't list them. */
        artifacts: z
          .object({
            total: storageGaugeSchema,
            kinds: z.array(
              z.object({ name: z.string(), count: z.number().int(), bytes: z.number() }),
            ),
          })
          .nullable(),
        cache: storageGaugeSchema.nullable(),
      }),
    ),
  }),
});
export type AdminStorage = z.infer<typeof adminStorageSchema>;

// ---------------------------------------------------------------------------------------------
// Logs (PRD §7.13, D-216): Cloudflare's Worker logs, read back with the analytics token
// ---------------------------------------------------------------------------------------------

/** How far back the Logs page reads (Cloudflare keeps 3 days on the Free plan). */
export const LOG_RANGES = ['1h', '24h', '3d'] as const;
export type LogRange = (typeof LOG_RANGES)[number];

/** A Cloudflare request id (`cf-ray`), with or without the data centre: "8f3a1b2c4d5e6f70-TLV". */
export const rayIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{16}(-[A-Z]{3})?$/i);

export const adminLogsQuerySchema = z
  .object({
    range: z.enum(LOG_RANGES).default('24h'),
    /** Only problems (server errors, logged errors, stopped requests); `false`: everything. */
    problems: flag.default(true),
    /** One request's lines, by its `cf-ray` (then range and problems don't apply). */
    ray: rayIdSchema.optional(),
  })
  .strict();
export type AdminLogsQuery = z.input<typeof adminLogsQuerySchema>;

/**
 * One log line, only fields without content: never IP, browser, country, query string or body.
 * Absent fields are null.
 */
export const logEntrySchema = z.object({
  /** When (ms). */
  at: z.number(),
  /** `fetch` for a request, `cron` for the hourly job. */
  trigger: z.string().nullable(),
  method: z.string().nullable(),
  /** The URL's path only. */
  path: z.string().nullable(),
  status: z.number().int().nullable(),
  /** `ok`, or why the request stopped (`exceededCpu`, `exception`, …). */
  outcome: z.string().nullable(),
  /** `log`, `info`, `warn`, `error` for lines the app writes; null for the request line. */
  level: z.string().nullable(),
  /** The line the app wrote (its own JSON: names, counts, ids). */
  message: z.string().nullable(),
  /** How long the request took (ms). */
  durationMs: z.number().nullable(),
  /** The request's `cf-ray`. */
  ray: z.string().nullable(),
});
export type LogEntry = z.infer<typeof logEntrySchema>;

export const adminLogsSchema = z.object({
  /** false when the analytics token isn't configured. */
  configured: z.boolean(),
  /** Newest first. */
  entries: z.array(logEntrySchema),
  /** More lines matched than were returned: narrow the range or search a `cf-ray`. */
  truncated: z.boolean(),
});
export type AdminLogs = z.infer<typeof adminLogsSchema>;

// ---------------------------------------------------------------------------------------------
// CSV import (PRD §8.3, FR-A60–61)
// ---------------------------------------------------------------------------------------------

export const IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024;

export const importQuerySchema = z
  .object({
    dryRun: flag.default(true),
    createMissingTopics: flag.default(false),
  })
  .strict();

const csvIssueSchema = z.object({ row: z.number().int(), column: z.string(), message: z.string() });
export type CsvIssueView = z.infer<typeof csvIssueSchema>;

export const importReportSchema = z.object({
  dryRun: z.boolean(),
  committed: z.boolean(),
  totals: z
    .object({
      newTerms: z.number().int(),
      mergedTerms: z.number().int(),
      newMeanings: z.number().int(),
      newLinks: z.number().int(),
      newGlosses: z.number().int(),
      newHints: z.number().int(),
      newOtherSynonyms: z.number().int(),
      newLiteralEntries: z.number().int(),
      newTopics: z.number().int(),
      skippedDuplicates: z.number().int(),
      sampleSetChanges: z.number().int(),
    })
    .nullable(),
  errors: z.array(csvIssueSchema),
  warnings: z.array(csvIssueSchema),
  skippedConcurrent: z.number().int(),
  batches: z.number().int(),
});
export type ImportReportView = z.infer<typeof importReportSchema>;

// ---------------------------------------------------------------------------------------------
// Secrets (D-223): what each token, secret and key is for, where it lives, and when it expires.
// Values are never read back or shown.

/** `token`: issued by a service, with permissions and often an end date. `secret`: a random value
 * the owner makes. `key`: issued by a service under a fixed name, or an encryption key. */
export const SECRET_KINDS = ['token', 'secret', 'key'] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/**
 * Where a secret lives: `worker` (the Worker's Variables and Secrets), `appEnv` (this repository's
 * `production` environment on GitHub), `contentRepo` / `contentEnv` (the content repository's
 * secrets / its `backups` environment), or two places at once.
 */
export type SecretPlace =
  'worker' | 'appEnv' | 'contentRepo' | 'contentEnv' | 'workerAndContent' | 'contentAndOffline';

/** Every secret the app and its workflows use, tokens first (they expire). */
export const SECRETS = [
  { id: 'analyticsToken', kind: 'token', variable: 'CF_ANALYTICS_TOKEN', place: 'worker' },
  { id: 'deployToken', kind: 'token', variable: 'CLOUDFLARE_API_TOKEN', place: 'appEnv' },
  {
    id: 'backupReadToken',
    kind: 'token',
    variable: 'CLOUDFLARE_D1_READ_TOKEN',
    place: 'contentRepo',
  },
  {
    id: 'backupExportToken',
    kind: 'token',
    variable: 'CLOUDFLARE_D1_EXPORT_TOKEN',
    place: 'contentEnv',
  },
  { id: 'authSecret', kind: 'secret', variable: 'BETTER_AUTH_SECRET', place: 'worker' },
  { id: 'practiceSecret', kind: 'secret', variable: 'PRACTICE_TOKEN_SECRET', place: 'worker' },
  { id: 'guestSecret', kind: 'secret', variable: 'USAGE_HASH_SECRET', place: 'worker' },
  {
    id: 'reportSecret',
    kind: 'secret',
    variable: 'BACKUP_REPORT_SECRET',
    place: 'workerAndContent',
  },
  { id: 'googleSecret', kind: 'key', variable: 'GOOGLE_CLIENT_SECRET', place: 'worker' },
  { id: 'turnstileSecret', kind: 'key', variable: 'TURNSTILE_SECRET_KEY', place: 'worker' },
  {
    id: 'backupKey',
    kind: 'key',
    variable: 'BACKUP_AGE_RECIPIENT',
    place: 'contentAndOffline',
  },
] as const satisfies readonly {
  id: string;
  kind: SecretKind;
  variable: string;
  place: SecretPlace;
}[];
export type SecretId = (typeof SECRETS)[number]['id'];
export const SECRET_IDS = SECRETS.map((s) => s.id) as [SecretId, ...SecretId[]];

/** A secret's state: `unknown` while an expiry hasn't been reported yet. */
export const secretStatusSchema = z.enum(['ok', 'warn', 'danger', 'unknown']);
export type SecretStatus = z.infer<typeof secretStatusSchema>;

export const secretViewSchema = z.object({
  id: z.enum(SECRET_IDS),
  /** Whether the Worker has it; null where the app can't see it (GitHub, offline). */
  set: z.boolean().nullable(),
  /** Tokens only: their expiry, or null while it isn't known (not reported yet, or unreadable). */
  expires: tokenExpirySchema.nullable().optional(),
  /** Tokens only: when the expiry was read (ms); null when it never was. */
  checkedAt: z.number().int().nullable().optional(),
  status: secretStatusSchema,
});
export type SecretView = z.infer<typeof secretViewSchema>;

export const adminSecretsSchema = z.object({
  /** The worst of the secrets (unknown counts as OK): the menu's dot and the Dashboard's row. */
  status: meterStatusSchema,
  secrets: z.array(secretViewSchema),
  /** The GitHub repositories ("owner/name"), for links; null while unknown. */
  repos: z.object({ app: z.string().nullable(), content: z.string().nullable() }),
});
export type AdminSecrets = z.infer<typeof adminSecretsSchema>;
