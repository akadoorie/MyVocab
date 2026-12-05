import { cardDirectionSchema, practiceCardSchema } from '@myvocab/contracts';
import type { PracticeState, StartChoices } from '@myvocab/core';
import { z } from 'zod';
import { readJson, removeKey, writeJson } from '../../lib/storage';
import type { CardView } from './card-view';

/**
 * The current practice lives in sessionStorage so a refresh resumes it (PRD FR-L33). It holds the
 * term ids, state, ready cards and practice token of this practice only; it is removed when the
 * practice ends. (v2: terms and meanings, D-133; a v1 practice from before is dropped.)
 */
const KEY = 'myvocab.practice.v2';

const ids = z.array(z.string());
const mark = z.object({
  id: z.string(),
  round: z.number().int().min(1),
  /** Know · ask again (FR-L27a); without it a refresh would turn it into a plain Know. */
  again: z.literal(true).optional(),
});

const practiceStateSchema = z.object({
  phase: z.enum(['deciding', 'revealed', 'roundBreak', 'finished', 'stopped']),
  round: z.number().int().min(1),
  order: ids,
  index: z.number().int().min(0),
  side: z.enum(['front', 'back']),
  hintsShown: z.boolean(),
  hintsOpen: ids.optional(),
  nextRound: ids,
  known: z.array(mark),
  totalCards: z.number().int().min(1),
  rng: z.number().int(),
}) satisfies z.ZodType<PracticeState>;

const storedPracticeSchema = z.object({
  cards: z.array(practiceCardSchema.extend({ direction: cardDirectionSchema })).min(1),
  state: practiceStateSchema,
  /** Signed-in learners: the signed list of served cards, sent with the progress (§14.3). */
  practiceToken: z.string().nullable(),
  /** Saving cards was switched on when the practice started (FR-L81). */
  savingEnabled: z.boolean(),
  /** Bookmarks changed in this practice, by term id (the card's `saved` is the state at start). */
  saves: z.record(z.string(), z.boolean()),
  /** Countdown on the break between rounds, from the settings at start (D-068). */
  continueSeconds: z.number().int().min(0).max(30).optional(),
  /** Next's countdown after "I don't know", from the settings at start (D-069). */
  nextSeconds: z.number().int().min(0).max(30).optional(),
  /** The idle knock and the exit to Home, in minutes, from the settings at start (D-138). */
  knockMinutes: z.number().int().min(0).max(60).optional(),
  idleExitMinutes: z.number().int().min(1).max(480).optional(),
  selection: z.object({
    sourceLang: z.string(),
    targetLang: z.string(),
    topicId: z.number().int().nullable(),
    size: z.number().int(),
    sample: z.boolean().optional(),
    saved: z.boolean().optional(),
  }),
  isGuest: z.boolean(),
  /** The summary's celebration was shown (FR-L32a); after Back it isn't repeated. */
  celebrated: z.boolean().optional(),
  /** The round whose break played its round path (D-177); after Back it isn't repeated. */
  roundShown: z.number().int().optional(),
  /** Flip was pressed in this practice: it stops pulsing (D-066). */
  flipped: z.boolean().optional(),
  /** When the last tap, click, key or swipe happened (the idle flow, D-137). */
  lastActivity: z.number().optional(),
});

export type StoredPractice = {
  cards: CardView[];
  state: PracticeState;
  practiceToken: string | null;
  savingEnabled: boolean;
  saves: Record<string, boolean>;
  continueSeconds?: number;
  nextSeconds?: number;
  knockMinutes?: number;
  idleExitMinutes?: number;
  selection: StartChoices;
  isGuest: boolean;
  celebrated?: boolean;
  roundShown?: number;
  flipped?: boolean;
  lastActivity?: number;
};

const isStoredPractice = (v: unknown): v is StoredPractice => {
  const parsed = storedPracticeSchema.safeParse(v);
  if (!parsed.success) return false;
  const cardIds = new Set(parsed.data.cards.map((c) => c.termId));
  return parsed.data.state.order.every((id) => cardIds.has(id));
};

/**
 * A practice saved before "explanation" became "gloss" (D-142) has `back.kind: 'explanation'` and
 * an `explanation` on each meaning: converted when read, so a practice running during that deploy
 * carries on. A one-off converter: the practice lives in sessionStorage, so it can go later.
 */
function fromBeforeGloss(value: unknown): unknown {
  const cards = (value as { cards?: unknown } | null)?.cards;
  if (!Array.isArray(cards)) return value;
  return {
    ...(value as object),
    cards: cards.map((card: unknown) => {
      const back = (card as { back?: { kind?: unknown; meanings?: unknown } } | null)?.back;
      if (!back || !Array.isArray(back.meanings)) return card;
      return {
        ...(card as object),
        back: {
          ...back,
          kind: back.kind === 'explanation' ? 'gloss' : back.kind,
          meanings: back.meanings.map((m: unknown) => {
            if (!m || typeof m !== 'object' || !('explanation' in m)) return m;
            const { explanation, ...rest } = m as { explanation: unknown };
            return { ...rest, gloss: explanation };
          }),
        },
      };
    }),
  };
}

export function loadPractice(): StoredPractice | null {
  const value = fromBeforeGloss(readJson('session', KEY, (v): v is unknown => v !== null));
  return isStoredPractice(value) ? value : null;
}

export function savePractice(practice: StoredPractice): void {
  writeJson('session', KEY, practice);
}

export function clearPractice(): void {
  removeKey('session', KEY);
}
