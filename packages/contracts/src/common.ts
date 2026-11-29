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
