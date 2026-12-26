import type { HomeResponse } from '@myvocab/contracts';
import { createPractice, randomSeed, type StartChoices } from '@myvocab/core';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { RETRY_DELAYS_MS, retryState } from '../../lib/auto-reload';
import { HOME_QUERY_KEY } from '../../lib/session';
import { strings, topicName } from '../../strings';
import { withDirection } from '../practice/card-view';
import { savePractice } from '../practice/practice-storage';
import { useProgress } from '../practice/ProgressProvider';
import { useTurnstile } from './useTurnstile';
import { dailyLimitText, isDailyLimit } from '../../lib/daily-limit';

/** Which set fewer cards came from: named when shown, so it follows a language switch. */
export type NoticeTopic = 'sample' | 'saved' | 'all' | { name: string; nameHe: string | null };
export type PracticeStartNotice = { insufficient?: { returned: number; topic: NoticeTopic } };

/** "Only N new cards in <topic>", in the language now shown (FR-L8). */
export function insufficientText(notice: { returned: number; topic: NoticeTopic }): string {
  const { topic } = notice;
  const label =
    topic === 'sample'
      ? strings.setup.sampleSet
      : topic === 'saved'
        ? strings.setup.savedCards
        : topic === 'all'
          ? strings.setup.general
          : topicName(topic);
  return strings.practice.insufficient(notice.returned, label);
}

/** `started`: on the way to the practice; `empty`: no new cards for these choices; `failed`: see `error`. */
export type StartResult = 'started' | 'empty' | 'failed';

/**
 * A guest's daily-limit message from the refusal's details (D-191): the limit, and when it starts
 * again (the next UTC midnight) in the visitor's own clock, "today" when that is still today there.
 */
export function guestLimitMessage(details: unknown, now = new Date()): string {
  const d = (details ?? {}) as { limit?: unknown; resetsAt?: unknown };
  const limit = typeof d.limit === 'number' ? d.limit : null;
  const reset = typeof d.resetsAt === 'string' ? new Date(d.resetsAt) : null;
  if (!reset || Number.isNaN(reset.getTime()))
    return strings.setup.guestDailyLimit(limit, null, false);
  const two = (n: number) => String(n).padStart(2, '0');
  const time = `${two(reset.getHours())}:${two(reset.getMinutes())}`;
  return strings.setup.guestDailyLimit(limit, time, reset.toDateString() === now.toDateString());
}

function remainingOf(details: unknown): number {
  const remaining = (details as { remaining?: unknown } | undefined)?.remaining;
  return typeof remaining === 'number' ? remaining : 0;
}

/**
 * Starting a practice (PRD FR-L7–L10), shared by the start card and the summary's "New practice"
 * (which starts the next practice with the same choices, without going through the start card). For
 * guests it runs the invisible Turnstile check; render `containerRef` where an interactive
 * challenge may appear. `meta` (the home data) may still be loading (`undefined`): `start` then
 * reports a generic error, so callers disable their button until it is there.
 */
export function useStartPractice({
  meta,
  isGuest,
}: {
  meta: HomeResponse | undefined;
  isGuest: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const progress = useProgress();
  const { containerRef, getToken } = useTurnstile(
    meta?.turnstileSiteKey,
    isGuest && (meta?.guest.enabled ?? false),
  );
  const [starting, setStarting] = useState(false);
  const [error, setErrorText] = useState<string | null>(null);
  // A guest who reached the daily limit is offered Sign in under the message (D-191).
  const [offerSignIn, setOfferSignIn] = useState(false);
  const setError = (message: string | null) => {
    setErrorText(message);
    setOfferSignIn(false);
  };

  async function start(
    choices: StartChoices,
    options: { replace?: boolean } = {},
  ): Promise<StartResult> {
    if (!meta) {
      setError(strings.setup.genericError);
      return 'failed';
    }
    setStarting(true);
    setError(null);
    try {
      return await attempt(meta, choices, options, 0);
    } finally {
      setStarting(false);
    }
  }

  /**
   * One try. An unexpected failure ("Something went wrong") is retried on the D-092 timing: after
   * 1 second quietly, then twice 2 seconds apart with "Refreshing in 2 seconds", then the error.
   */
  async function attempt(
    meta: HomeResponse,
    choices: StartChoices,
    options: { replace?: boolean },
    tries: number,
  ): Promise<StartResult> {
    const retry = async (): Promise<StartResult> => {
      const state = retryState(tries);
      if (state === 'failed') {
        setError(strings.setup.genericError);
        return 'failed';
      }
      setError(state === 'retrying' ? strings.setup.genericRetrying : null);
      await new Promise((resolve) => window.setTimeout(resolve, RETRY_DELAYS_MS[tries]));
      return attempt(meta, choices, options, tries + 1);
    };
    try {
      const turnstileToken = isGuest ? await getToken() : undefined;
      const res = await api.startPractice({
        langSource: choices.sourceLang,
        langTarget: choices.targetLang,
        selection:
          choices.saved && !isGuest
            ? { kind: 'saved' }
            : choices.topicId === null || isGuest
              ? { kind: 'all' }
              : { kind: 'topic', topicId: choices.topicId },
        ...(isGuest ? {} : { size: choices.size }),
        ...(choices.sample && !isGuest ? { sample: true } : {}),
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      if (res.cards.length === 0) return 'empty';
      if (res.practiceToken) progress?.set(res.practiceToken, [], []);
      savePractice({
        cards: withDirection(res.cards, res.direction),
        state: createPractice(
          res.cards.map((c) => c.termId),
          randomSeed(),
        ),
        practiceToken: res.practiceToken,
        savingEnabled: meta.saved.enabled,
        saves: {},
        continueSeconds: meta.continueSeconds,
        nextSeconds: meta.nextSeconds,
        knockMinutes: meta.knockMinutes,
        idleExitMinutes: meta.idleExitMinutes,
        selection: choices,
        isGuest,
      });
      const topic: NoticeTopic =
        isGuest || choices.sample
          ? 'sample'
          : choices.saved
            ? 'saved'
            : choices.topicId === null
              ? 'all'
              : (() => {
                  const found = meta.topics.find((c) => c.id === choices.topicId);
                  return found ? { name: found.name, nameHe: found.nameHe } : 'all';
                })();
      const notice: PracticeStartNotice =
        res.returned < res.requested ? { insufficient: { returned: res.returned, topic } } : {};
      setError(null);
      navigate('/practice', { state: notice, replace: options.replace ?? false });
      return 'started';
    } catch (e) {
      if (e instanceof ApiError && e.code === 'BOT_CHECK_FAILED')
        setError(strings.setup.botCheckFailed);
      else if (e instanceof ApiError && e.code === 'RATE_LIMITED' && !isGuest)
        setError(strings.setup.dailyCap(remainingOf(e.details)));
      else if (e instanceof ApiError && e.code === 'UNAUTHORIZED' && !isGuest) {
        setError(strings.setup.sessionExpired);
        void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
      } else if (e instanceof ApiError && e.code === 'RATE_LIMITED') {
        setError(guestLimitMessage(e.details));
        setOfferSignIn(true);
      } else if (e instanceof ApiError && e.code === 'UNAUTHORIZED')
        setError(strings.setup.guestsDisabled);
      // Turned off in Languages after this page was loaded (D-259).
      else if (e instanceof ApiError && e.code === 'CONFLICT') {
        setError(strings.setup.directionOff);
        void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
      }
      // Maintenance: the admin's own message (written in any language), or ours.
      else if (e instanceof ApiError && e.code === 'FORBIDDEN')
        setError(meta.maintenance.message || strings.nav.maintenance);
      else if (e instanceof Error && e.message.startsWith('Turnstile'))
        setError(strings.setup.botCheckFailed);
      // The daily database limit (D-304): retrying can't help before it resets.
      else if (isDailyLimit(e)) setError(dailyLimitText(e));
      else return retry();
      return 'failed';
    }
  }

  return { start, starting, error, offerSignIn, setError, containerRef };
}
