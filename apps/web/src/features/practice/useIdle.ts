import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The idle flow of a practice (D-137). Idle means no tap, click, key or swipe, measured from the last
 * one, time away included; automatic moves (the Next and Continue countdowns), animations and hint
 * demos are not activity.
 *
 * - 2 min: the knock on the glass (once per idle spell);
 * - 3 min: "No activity in the last 3 minutes", with Keep practising / Exit;
 * - 5 min: the same with a 60-second countdown;
 * - 6 min: back to Home (the caller ends the practice, keeping what was marked).
 *
 * Phones freeze timers while away: the stage comes from the clock, so coming back after 4 minutes
 * shows the first message, and after 7 minutes goes straight to Home.
 */
export const IDLE_KNOCK_MS = 2 * 60_000;
export const IDLE_WARN_MS = 3 * 60_000;
export const IDLE_COUNTDOWN_MS = 5 * 60_000;
export const IDLE_EXIT_MS = 6 * 60_000;

export type IdleStage = 'active' | 'knock' | 'warn' | 'countdown' | 'exit';

export function idleStage(elapsedMs: number): IdleStage {
  if (elapsedMs >= IDLE_EXIT_MS) return 'exit';
  if (elapsedMs >= IDLE_COUNTDOWN_MS) return 'countdown';
  if (elapsedMs >= IDLE_WARN_MS) return 'warn';
  if (elapsedMs >= IDLE_KNOCK_MS) return 'knock';
  return 'active';
}

/** The user events that count as activity. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;

export function useIdle({
  enabled,
  initialLastActivity,
  onExit,
  now = Date.now,
}: {
  enabled: boolean;
  /** When the last activity was (kept with the practice, so a refresh doesn't reset it). */
  initialLastActivity?: number | undefined;
  onExit: () => void;
  now?: () => number;
}) {
  const [last, setLast] = useState(() => initialLastActivity ?? now());
  const [clock, setClock] = useState(now);

  const bump = useCallback(() => {
    const t = now();
    setLast(t);
    setClock(t);
  }, [now]);

  // While the message shows, presses aren't activity: only its buttons decide. Otherwise pressing
  // Exit would count as activity on the way down, close the message, and the click would be lost.
  const messageOpen = useRef(false);
  useEffect(() => {
    if (!enabled) return;
    const onActivity = () => {
      if (!messageOpen.current) bump();
    };
    for (const type of ACTIVITY_EVENTS) document.addEventListener(type, onActivity, true);
    return () => {
      for (const type of ACTIVITY_EVENTS) document.removeEventListener(type, onActivity, true);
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
  const stage: IdleStage = enabled ? idleStage(elapsed) : 'active';
  useEffect(() => {
    messageOpen.current = stage === 'warn' || stage === 'countdown';
  }, [stage]);

  useEffect(() => {
    if (stage === 'exit') onExit();
  }, [stage, onExit]);

  return {
    stage,
    lastActivity: last,
    secondsLeft: Math.max(0, Math.ceil((IDLE_EXIT_MS - elapsed) / 1000)),
    /** "Keep practising" (a tap anyway, but the dialog's own button says so too). */
    keep: bump,
  };
}
