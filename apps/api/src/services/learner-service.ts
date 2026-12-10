import {
  KNOWN_PAGE_SIZE,
  SAVED_PAGE_SIZE,
  type KnownListResponse,
  type PracticeProgressRequest,
  type PracticeProgressResponse,
  type RestoreKnownRequest,
  type SaveResult,
  type SavedListResponse,
  type TermListFilter,
  type TermListSort,
} from '@myvocab/contracts';
import type { TextDir } from '@myvocab/core';
import { z } from 'zod';
import { verifyPracticeToken } from '../auth/practice-token';
import { decodeCursor, encodeCursor } from '../lib/cursor';
import { ValidationError } from '../middleware/errors';
import type {
  D1LearnerTerms,
  LearnerCursor,
  LearnerListKind,
  LearnerRow,
  LearnerSort,
} from '../repositories/d1/learner-terms';
import type { LanguageRepository } from '../repositories/interfaces';
import type { SettingsService } from './settings-service';
import type { UsageLimitService } from './usage-limit-service';

export type LearnerListInput = TermListFilter & { sort: TermListSort; cursor?: string | undefined };

const cursorSchema = z.tuple([
  z.union([z.number().int(), z.string().max(400)]),
  z.string().max(64),
  z.string().max(20),
]);

function encode(sort: LearnerSort, row: LearnerRow): string {
  return encodeCursor([sort === 'az' ? row.normalizedText : row.at, row.termId, row.langTarget]);
}

function decode(sort: LearnerSort, raw: string): LearnerCursor {
  const parsed = cursorSchema.safeParse(decodeCursor(raw));
  if (!parsed.success || (sort === 'az') !== (typeof parsed.data[0] === 'string')) {
    throw new ValidationError('Invalid cursor');
  }
  const [key, termId, langTarget] = parsed.data;
  return { key, termId, langTarget };
}

/**
 * A signed-in learner's known terms, saved cards and practice progress (PRD §6.4–6.7, §12.3).
 * `userId` always comes from the session, never from the request.
 */
export class LearnerService {
  constructor(
    private readonly deps: {
      terms: D1LearnerTerms;
      languages: LanguageRepository;
      settings: SettingsService;
      limits: UsageLimitService;
      tokenSecret: string;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async page(kind: LearnerListKind, userId: string, input: LearnerListInput, size: number) {
    const { sort, cursor, ...filter } = input;
    const languages = await this.deps.languages.listAll();
    const langs = languages.map((l) => l.code);
    const dirOf = (code: string): TextDir => languages.find((l) => l.code === code)?.dir ?? 'ltr';
    const rows = await this.deps.terms.list(
      kind,
      userId,
      filter,
      sort,
      cursor ? decode(sort, cursor) : null,
      size + 1,
      langs,
    );
    const page = rows.slice(0, size);
    const [topics, total] = await Promise.all([
      this.deps.terms.topicsFor([...new Set(page.map((r) => r.termId))]),
      cursor ? Promise.resolve(null) : this.deps.terms.count(kind, userId, filter, langs),
    ]);
    const last = page[page.length - 1];
    return {
      rows: page.map((r) => ({
        termId: r.termId,
        text: r.text,
        lang: r.lang,
        dir: dirOf(r.lang),
        langTarget: r.langTarget,
        targetDir: dirOf(r.langTarget),
        card: r.card,
        topics: topics.get(r.termId) ?? [],
        at: r.at,
        knownInRound: r.knownInRound,
      })),
      nextCursor: rows.length > size && last ? encode(sort, last) : null,
      total,
    };
  }

  async listKnown(userId: string, input: LearnerListInput): Promise<KnownListResponse> {
    const { rows, nextCursor, total } = await this.page('known', userId, input, KNOWN_PAGE_SIZE);
    return {
      terms: rows.map(({ at, knownInRound, ...r }) => ({
        ...r,
        knownAt: at,
        knownInRound: knownInRound ?? 1,
      })),
      nextCursor,
      total,
    };
  }

  async listSaved(userId: string, input: LearnerListInput): Promise<SavedListResponse> {
    const [{ rows, nextCursor, total }, limit] = await Promise.all([
      this.page('saved', userId, input, SAVED_PAGE_SIZE),
      input.cursor ? null : this.savedLimit(userId),
    ]);
    return {
      cards: rows.map(({ at, knownInRound: _round, ...r }) => ({ ...r, savedAt: at })),
      nextCursor,
      total,
      limit,
    };
  }

  /** The learner's own limit if an admin set one, or the default setting (FR-L83, FR-A43). */
  private async savedLimit(userId: string): Promise<number> {
    const own = await this.deps.terms.savedLimit(userId);
    return own ?? (await this.deps.settings.get())['saved.limitDefault'];
  }

  /** "Return to practices" for one direction (FR-L62). */
  removeKnown(userId: string, termId: string, langTarget: string): Promise<number> {
    return this.deps.terms.removeKnown(userId, termId, langTarget);
  }

  async restoreKnown(userId: string, req: RestoreKnownRequest): Promise<number> {
    if ('marks' in req) return this.deps.terms.removeKnownKeys(userId, req.marks);
    const langs = (await this.deps.languages.listAll()).map((l) => l.code);
    return this.deps.terms.removeKnownByFilter(userId, req.filter, langs);
  }

  /** Removing a saved card is sent at once and works while saving is switched off (FR-L81). */
  async removeSaved(userId: string, termId: string, langTarget: string): Promise<void> {
    await this.deps.terms.removeSaved(userId, [{ termId, langTarget }]);
  }

  /**
   * A practice's known marks and saves, in one request (D-137). Only cards listed in a valid practice
   * token of this learner count (§14.3); the rest are ignored.
   */
  async progress(userId: string, req: PracticeProgressRequest): Promise<PracticeProgressResponse> {
    const now = this.now();
    const settings = await this.deps.settings.get();
    const savedLimit = await this.savedLimit(userId);
    const token = await verifyPracticeToken(this.deps.tokenSecret, req.practiceToken, userId, now);
    if (!token) {
      return {
        known: 0,
        unknown: 0,
        saved: req.saved.map((s) => ({
          termId: s.termId,
          langTarget: s.langTarget,
          result: 'ignored',
        })),
        savedLimit,
      };
    }

    // Marks taken back first (FR-L53), so a card marked again in the same request stays marked.
    const takenBack = (req.unknown ?? []).filter((m) => token.has(m.termId, m.langTarget));
    const unknown =
      takenBack.length > 0 ? await this.deps.terms.removeKnownKeys(userId, takenBack) : 0;
    const marks = req.known.filter((m) => token.has(m.termId, m.langTarget));
    const known = await this.deps.terms.insertKnown(userId, marks, now);
    await this.deps.limits.countKnownMarks(known);

    // The last entry for a card decides (the learner may have saved and unsaved it).
    const finalState = new Map<string, { termId: string; langTarget: string; saved: boolean }>();
    for (const s of req.saved) finalState.set(`${s.termId}:${s.langTarget}`, s);
    const results = new Map<string, SaveResult>();
    const wanted = [...finalState.values()].filter((s) => {
      const ok = token.has(s.termId, s.langTarget);
      if (!ok) results.set(`${s.termId}:${s.langTarget}`, 'ignored');
      return ok;
    });
    const already = await this.deps.terms.savedKeys(userId, wanted);
    const toRemove = wanted.filter((s) => !s.saved && already.has(`${s.termId}:${s.langTarget}`));
    let toAdd = wanted.filter((s) => s.saved && !already.has(`${s.termId}:${s.langTarget}`));
    for (const s of wanted) {
      const key = `${s.termId}:${s.langTarget}`;
      if (s.saved && already.has(key)) results.set(key, 'saved');
      if (!s.saved && !already.has(key)) results.set(key, 'removed');
    }

    if (!settings['saved.enabled']) {
      for (const s of toAdd) results.set(`${s.termId}:${s.langTarget}`, 'paused');
      toAdd = [];
    }
    const changes = toAdd.length + toRemove.length;
    const cap = await this.deps.limits.consumeSavedChanges(
      userId,
      changes,
      settings['saved.dailyChangesMax'],
    );
    if (!cap.allowed) {
      for (const s of [...toAdd, ...toRemove])
        results.set(`${s.termId}:${s.langTarget}`, 'daily_cap');
    } else {
      await this.deps.terms.removeSaved(userId, toRemove);
      for (const s of toRemove) results.set(`${s.termId}:${s.langTarget}`, 'removed');
      // Removals first, so they make room within the limit.
      const room = Math.max(0, savedLimit - (await this.deps.terms.savedTotal(userId)));
      const fits = toAdd.slice(0, room);
      await this.deps.terms.insertSaved(userId, fits, now);
      for (const s of fits) results.set(`${s.termId}:${s.langTarget}`, 'saved');
      for (const s of toAdd.slice(room)) results.set(`${s.termId}:${s.langTarget}`, 'limit');
    }
    return {
      known,
      unknown,
      saved: req.saved
        .filter(
          (s, i, all) =>
            all.findLastIndex((x) => x.termId === s.termId && x.langTarget === s.langTarget) === i,
        )
        .map((s) => ({
          termId: s.termId,
          langTarget: s.langTarget,
          result: results.get(`${s.termId}:${s.langTarget}`) ?? 'ignored',
        })),
      savedLimit,
    };
  }
}
