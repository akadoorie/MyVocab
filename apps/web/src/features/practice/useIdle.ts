import { useCallback, useEffect, useState } from 'react';

/**
 * The idle flow of a practice (D-137, D-138). Idle means no tap, click, key or swipe, measured from
 * the last one, time away included; automatic moves (the Next and Continue countdowns), animations
 * and hint demos are not activity.
 *
 * - every `knockMinutes` (default 2): the knock on the glass, once for each multiple; 0 = never;
 * - at `exitMinutes` (default 60): back to Home (the caller ends the practice, keeping what was
 *   marked). There are no messages in between.
 *
 * Phones freeze timers while away: the stage comes from the clock, so coming back after several
 * knock times gives one knock, and after the exit time goes straight to Home.
 */
export const DEFAULT_KNOCK_MINUTES = 2;
export const DEFAULT_IDLE_EXIT_MINUTES = 60;
const MINUTE = 60_000;

export type IdleStage = 'active' | 'knock' | 'exit';

/** Where an idle spell stands: the stage, and which knock it's on (1 = the first, 0 = none yet). */
export function idleStage(
  elapsedMs: number,
  knockMinutes: number,
  exitMinutes: number,
): { stage: IdleStage; knockNumber: number } {
  if (elapsedMs >= exitMinutes * MINUTE) return { stage: 'exit', knockNumber: 0 };
  const knockNumber = knockMinutes > 0 ? Math.floor(elapsedMs / (knockMinutes * MINUTE)) : 0;
  return { stage: knockNumber > 0 ? 'knock' : 'active', knockNumber };
}

/** The user events that count as activity. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;

export function useIdle({
  enabled,
  initialLastActivity,
  onExit,
  knockMinutes = DEFAULT_KNOCK_MINUTES,
  exitMinutes = DEFAULT_IDLE_EXIT_MINUTES,
  now = Date.now,
}: {
  enabled: boolean;
  /** When the last activity was (kept with the practice, so a refresh doesn't reset it). */
  initialLastActivity?: number | undefined;
  onExit: () => void;
  /** From the settings at the practice's start (D-138). */
  knockMinutes?: number | undefined;
  exitMinutes?: number | undefined;
  now?: () => number;
}) {
  const [last, setLast] = useState(() => initialLastActivity ?? now());
  const [clock, setClock] = useState(now);

  const bump = useCallback(() => {
    const t = now();
    setLast(t);
    setClock(t);
  }, [now]);

  useEffect(() => {
    if (!enabled) return;
    for (const type of ACTIVITY_EVENTS) document.addEventListener(type, bump, true);
    return () => {
      for (const type of ACTIVITY_EVENTS) document.removeEventListener(type, bump, true);
    };
  }, [enabled, bump]);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => setClock(now());
    const timer = window.setInterval(tick, 1000);
    // Back from another app or a locked phone: work out where things stand at once.
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [enabled, now]);

  const elapsed = Math.max(0, clock - last);
  const { stage, knockNumber } = enabled
    ? idleStage(elapsed, knockMinutes, exitMinutes)
    : { stage: 'active' as const, knockNumber: 0 };

  useEffect(() => {
    if (stage === 'exit') onExit();
  }, [stage, onExit]);

  return { stage, knockNumber, lastActivity: last };
}
