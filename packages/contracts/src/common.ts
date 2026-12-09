import { z } from 'zod';

/** Building blocks shared by several contracts. */
export const langCodeSchema = z
  .string()
  .regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/, 'Invalid language code');
export const dirSchema = z.enum(['ltr', 'rtl']);
/** A term's or a meaning's id (D-133). */
export const uuidSchema = z.uuid();
/** An integer id: topics, audit entries. */
export const intIdSchema = z.number().int().positive();
/** A topic next to a term or in a picker; `nameHe` is its name in the Hebrew UI (D-080). */
export const topicRefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  nameHe: z.string().nullable(),
});

/** A language's card labels, ready to show (D-229): own, else English. */
export const cardLabelsSchema = z.object({
  translation: z.string(),
  translationAlsoLiteral: z.string(),
  gloss: z.string(),
  literal: z.string(),
  synonyms: z.string(),
  noSynonyms: z.string(),
  noHints: z.string(),
});
/** A language's own card labels, as stored: null = not written (English is shown). */
export const cardLabelsDraftSchema = z.object({
  translation: z.string().nullable(),
  translationAlsoLiteral: z.string().nullable(),
  gloss: z.string().nullable(),
  literal: z.string().nullable(),
  synonyms: z.string().nullable(),
  noSynonyms: z.string().nullable(),
  noHints: z.string().nullable(),
});
/** One label as the admin types it: trimmed (each line), at most 60 characters; blank = not written. */
const cardLabelInput = z
  .string()
  .max(60)
  .transform((v) => {
    const text = v
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
    return text === '' ? null : text;
  })
  .nullable();
/** The card labels in "Add a language" and Edit (D-229); a key left out keeps its value. */
export const cardLabelsInputSchema = z
  .object({
    translation: cardLabelInput,
    translationAlsoLiteral: cardLabelInput,
    gloss: cardLabelInput,
    literal: cardLabelInput,
    synonyms: cardLabelInput,
    noSynonyms: cardLabelInput,
    noHints: cardLabelInput,
  })
  .partial()
  .strict();
