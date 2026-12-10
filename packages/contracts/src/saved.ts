import { z } from 'zod';
import { termRowBase } from './known';

/** Saved cards (PRD §6.7, §12.3). Removing is sent at once; saving travels with the practice progress. */
export const SAVED_PAGE_SIZE = 50;

export const deleteSavedResponseSchema = z.object({ saved: z.literal(false) });

/** One row of "My saved cards" (FR-L84). */
export const savedCardSchema = termRowBase.extend({ savedAt: z.number().int() });
export type SavedCard = z.infer<typeof savedCardSchema>;

export const savedListResponseSchema = z.object({
  cards: z.array(savedCardSchema),
  nextCursor: z.string().nullable(),
  /** Total matching the filters; only on the first page (no cursor). */
  total: z.number().int().nonnegative().nullable(),
  /** The saved-cards limit that applies to this learner (FR-L83, D-247); only on the first page. */
  limit: z.number().int().nonnegative().nullable(),
});
export type SavedListResponse = z.infer<typeof savedListResponseSchema>;
