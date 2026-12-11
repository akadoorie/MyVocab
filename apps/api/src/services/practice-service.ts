import type {
  PracticeCard,
  PracticeCounts,
  PracticeSelectionInput,
  StartPracticeResponse,
} from '@myvocab/contracts';
import { directionKey } from '@myvocab/core';
import { signPracticeToken } from '../auth/practice-token';
import type { BotCheck } from '../auth/turnstile';
import {
  BotCheckFailedError,
  ConflictError,
  ForbiddenError,
  RateLimitedError,
  UnauthorizedError,
  ValidationError,
} from '../middleware/errors';
import { shuffle, type D1PracticePool, type PoolSelection } from '../repositories/d1/practice-pool';
import type { LanguageRepository, LanguageRow, TopicRepository } from '../repositories/interfaces';
import type { PublicCache } from '../lib/public-cache';
import type { SettingsService } from './settings-service';
import { nextDayStart, type UsageLimitService } from './usage-limit-service';

export type Requester =
  | { kind: 'guest'; ipHash: string; ip: string | null }
  | { kind: 'learner'; userId: string; isAdmin: boolean };

export type StartPracticeInput = {
  langSource: string;
  langTarget: string;
  selection: PracticeSelectionInput;
  size?: number | undefined;
  /** Ask for the sample set only (D-038). Honoured for admins; guests always get it. */
  sample?: boolean | undefined;
  turnstileToken?: string | undefined;
};

/** Learning practices (PRD §6.1–6.4, §6.7, §11.3, §12.1). */
export class PracticeService {
  constructor(
    private readonly deps: {
      languages: LanguageRepository;
      topics: TopicRepository;
      pool: D1PracticePool;
      settings: SettingsService;
      limits: UsageLimitService;
      botCheck: BotCheck;
      tokenSecret: string;
      /** The stored counts are the same for everyone: cached briefly (safeguard 3). */
      publicCache?: PublicCache;
      now?: () => number;
      random?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async activeLanguages(): Promise<LanguageRow[]> {
    return (await this.deps.languages.listAll()).filter((l) => l.isActive);
  }

  /** Refuses a language that isn't active and a direction that is off (D-259). */
  private async checkDirection(langSource: string, langTarget: string): Promise<LanguageRow[]> {
    const [languages, settings] = await Promise.all([
      this.activeLanguages(),
      this.deps.settings.get(),
    ]);
    const codes = new Set(languages.map((l) => l.code));
    if (!codes.has(langSource) || !codes.has(langTarget)) {
      throw new ValidationError('Unknown or inactive language');
    }
    if (settings['directions.off'].includes(directionKey(langSource, langTarget))) {
      throw new ConflictError('This direction is off', { reason: 'direction_off' });
    }
    return languages;
  }

  /**
   * Every count for one direction (D-064) from the stored counts (PRD §11.2): a learner's own known
   * terms are left out; guests get the full counts. "Saved cards" counts the learner's saved cards in
   * the direction, known ones included (FR-L85).
   */
  async counts(
    langSource: string,
    langTarget: string,
    requester: Requester,
  ): Promise<PracticeCounts> {
    await this.checkDirection(langSource, langTarget);
    return this.countsOf(langSource, langTarget, requester);
  }

  /** The same for a direction known to be offered (the default one). */
  async countsOf(
    langSource: string,
    langTarget: string,
    requester: Requester,
  ): Promise<PracticeCounts> {
    const cache = this.deps.publicCache ?? ((_key, compute) => compute());
    const total = await cache(`counts:${langSource}:${langTarget}`, () =>
      this.deps.pool.counts(langSource, langTarget),
    );
    if (requester.kind === 'guest') {
      return { all: total.all, sample: total.sample, saved: null, topics: total.topics };
    }
    const [known, saved] = await Promise.all([
      this.deps.pool.knownCounts(requester.userId, langSource, langTarget),
      this.deps.pool.savedCount(requester.userId, langSource, langTarget),
    ]);
    const topics: Record<number, number> = {};
    for (const [id, n] of Object.entries(total.topics)) {
      topics[Number(id)] = Math.max(0, n - (known.topics[Number(id)] ?? 0));
    }
    return {
      all: Math.max(0, total.all - known.all),
      sample: Math.max(0, total.sample - known.sample),
      saved,
      topics,
    };
  }

  /**
   * What a requester may play (D-038): guests always get the sample set across every topic,
   * whatever they ask for; admins get it when they ask; saved cards need a signed-in learner.
   */
  private async poolSelection(
    input: StartPracticeInput,
    requester: Requester,
  ): Promise<PoolSelection | 'saved'> {
    if (input.selection.kind === 'saved') {
      if (requester.kind === 'guest')
        throw new UnauthorizedError('Sign-in to practise saved cards');
      return 'saved';
    }
    const sampleOnly = requester.kind === 'guest' || (requester.isAdmin && input.sample === true);
    const topicId = !sampleOnly && input.selection.kind === 'topic' ? input.selection.topicId : 0;
    if (topicId !== 0) {
      const topic = (await this.deps.topics.listAll()).find((c) => c.id === topicId);
      if (!topic?.isActive) throw new ValidationError('Unknown or inactive topic');
    }
    return {
      langSource: input.langSource,
      langTarget: input.langTarget,
      topicId,
      sample: sampleOnly ? 1 : 0,
      userId: requester.kind === 'learner' ? requester.userId : null,
    };
  }

  async start(input: StartPracticeInput, requester: Requester): Promise<StartPracticeResponse> {
    const settings = await this.deps.settings.get();
    const isAdmin = requester.kind === 'learner' && requester.isAdmin;
    if (settings['maintenance.enabled'] && !isAdmin) {
      throw new ForbiddenError(settings['maintenance.message'] || 'FlipGloss is under maintenance');
    }

    let size: number;
    if (requester.kind === 'guest') {
      if (!settings['guests.enabled']) throw new UnauthorizedError('Sign-in to start a practice');
      size = settings['guests.practiceSize']; // guests can't choose (FR-L6)
    } else {
      size = input.size ?? settings['practice.defaultSize'];
      if (!settings['practice.sizeOptions'].includes(size) || size > settings['practice.maxSize']) {
        throw new ValidationError(
          `Amount must be one of ${settings['practice.sizeOptions'].join(', ')}`,
        );
      }
    }
    // Reads only: an invalid language or topic is refused before anything is counted.
    const languages = await this.checkDirection(input.langSource, input.langTarget);
    const selection = await this.poolSelection(input, requester);

    if (requester.kind === 'guest') {
      // Bot check first: an unverified request must not write anything (PRD §11.2 rule 4).
      if (!(await this.deps.botCheck.verify(input.turnstileToken, requester.ip))) {
        throw new BotCheckFailedError();
      }
      const decision = await this.deps.limits.consumeGuestPractice(
        requester.ipHash,
        settings['guests.practicesPerDay'],
      );
      if (!decision.allowed) {
        // The app words the message in the visitor's language and time zone (D-191).
        throw new RateLimitedError('Daily guest practice limit reached', {
          limit: settings['guests.practicesPerDay'],
          resetsAt: nextDayStart(this.now()),
        });
      }
    } else if (!isAdmin) {
      // Saved-cards practices count toward the daily card limit too (§14.3).
      const decision = await this.deps.limits.reserveLearnerCards(
        requester.userId,
        size,
        settings['users.cardsPerDay'],
      );
      if (!decision.allowed) {
        throw new RateLimitedError('Daily card limit reached', { remaining: decision.remaining });
      }
    }

    const random = this.deps.random ?? Math.random;
    let termIds: string[];
    if (selection === 'saved') {
      const userId = (requester as { userId: string }).userId;
      const saved = await this.deps.pool.savedTermIds(userId, input.langSource, input.langTarget);
      termIds = shuffle(saved, random).slice(0, size);
    } else {
      termIds = await this.deps.pool.pick(
        selection,
        size,
        await this.deps.pool.available(selection),
      );
    }
    const cardsById = await this.deps.pool.cards(termIds, input.langTarget);
    const savedSet =
      requester.kind === 'learner'
        ? await this.deps.pool.savedAmong(requester.userId, termIds, input.langTarget)
        : null;
    const cards: PracticeCard[] = termIds.flatMap((id) => {
      const card = cardsById.get(id);
      if (!card) return [];
      return [savedSet ? { ...card, saved: savedSet.has(id) } : card];
    });

    if (requester.kind === 'learner' && !isAdmin) {
      await this.deps.limits.releaseLearnerCards(requester.userId, size - cards.length);
      if (cards.length > 0) await this.deps.limits.countLearnerPractice();
    }
    const dirOf = (code: string) => languages.find((l) => l.code === code)?.dir ?? 'ltr';
    return {
      requested: size,
      returned: cards.length,
      direction: {
        langSource: input.langSource,
        langTarget: input.langTarget,
        sourceDir: dirOf(input.langSource),
        targetDir: dirOf(input.langTarget),
      },
      practiceToken:
        requester.kind === 'learner'
          ? await signPracticeToken(
              this.deps.tokenSecret,
              requester.userId,
              cards.map((c) => ({ termId: c.termId, langTarget: input.langTarget })),
              this.now(),
            )
          : null,
      cards,
    };
  }
}
