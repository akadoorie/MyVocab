import type { practiceSummary } from '@myvocab/core';
import { PRACTICE_DONE_KEY } from '../../components/InstallHint';
import { writeFlag } from '../../lib/storage';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { Button3D } from '../../components/Button3D';
import { ButtonText } from '../../components/ButtonText';
import { ChevronIcon, HomeIcon, KeyboardIcon } from '../../components/Icons';
import { SameWidth } from '../../components/SameWidth';
import { en } from '../../strings.en';
import { he } from '../../strings.he';
import { startGoogleSignIn } from '../../lib/session';
import { strings } from '../../strings';
import { CELEBRATION_MS, Confetti, Crown, useApplause, useSoundSetting } from './Celebration';
import { RoundPath } from './RoundPath';
import { SummaryTermsPanel, type SummaryTermLists } from './SummaryTerms';
import { useCountdown } from './useCountdown';

/** Animations are skipped for "reduce motion" (and where it can't be detected, e.g. tests). */
function motionAllowed(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
}

/** Moves keyboard focus to the main action of a screen when it appears. */
function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

/** Seconds before the break moves on by itself, when the practice doesn't say (D-067, D-068). */
export const DEFAULT_CONTINUE_SECONDS = 10;

/**
 * When the term tiles start pressing themselves (D-180): after the celebration, once the crown has
 * flown in and bounced; on a later visit (after Back), shortly after the summary appears. Then
 * every 5 seconds for as long as the summary shows (D-181; the loop is in base.css).
 */
export const TILE_INVITE_MS = CELEBRATION_MS + 2600;
export const TILE_INVITE_AGAIN_MS = 1000;

/**
 * The break between rounds (PRD FR-L31, D-067): "Round 3 · 2 cards left", what was known, then
 * Home and Continue side by side as on the summary. Continue counts down and moves on by itself.
 * Above the heading, the round path (D-177).
 */
export function RoundBreak({
  round,
  remaining,
  knew,
  total,
  onContinue,
  onBack,
  onHome,
  paused = false,
  seconds = DEFAULT_CONTINUE_SECONDS,
  animatePath = false,
  onPathAnimated = () => undefined,
}: {
  /** The round that comes next (the heading's). */
  round: number;
  remaining: number;
  /** Known in the round that just ended, of `total` cards. */
  knew: number;
  total: number;
  onContinue: () => void;
  onBack: () => void;
  /** Asks first (the dialog lives in the practice page). */
  onHome: () => void;
  /** The "Are you sure?" question is open: the countdown waits. */
  paused?: boolean;
  /** Countdown length, an admin setting (D-068); 0 = none. */
  seconds?: number;
  /** First time on this break: the round path plays (D-177). */
  animatePath?: boolean;
  onPathAnimated?: () => void;
}) {
  const focusRef = useFocusOnMount<HTMLButtonElement>();
  const { left, counting, running } = useCountdown(seconds, onContinue, { paused });
  return (
    <section className="glass m-auto flex w-full max-w-lg flex-col items-center gap-8 px-6 py-12 text-center">
      {/* The heading and the line under it keep the height of the taller language (the Hebrew
          heading can wrap onto two lines), so the card doesn't change size when switching (D-129). */}
      <RoundPath round={round - 1} animate={animatePath} onAnimated={onPathAnimated} />
      <div className="flex w-full flex-col gap-3">
        <h1 className="text-3xl font-bold tracking-tight">
          <SameWidth
            block
            shown={strings.practice.roundBreak(round, remaining)}
            others={[en, he].map((l) => l.practice.roundBreak(round, remaining))}
          />
        </h1>
        <p className="text-muted">
          <SameWidth
            block
            shown={strings.practice.roundRecap(knew, total, remaining)}
            others={[en, he].map((l) => l.practice.roundRecap(knew, total, remaining))}
          />
        </p>
      </div>
      {/* Home on the left and Continue on the right in every language, Hebrew too (D-088). */}
      <div className="flex items-start gap-3 rtl:flex-row-reverse">
        <Button3D
          variant="stop"
          onClick={onHome}
          aria-label={strings.summary.home}
          title={strings.summary.home}
        >
          {/* A house, not the word (D-086). */}
          <HomeIcon className="h-6 w-6" />
        </Button3D>
        <div className="flex flex-col items-center gap-2">
          <Button3D
            ref={focusRef}
            onClick={onContinue}
            className="relative overflow-hidden"
            data-testid="continue"
          >
            {/* As wide in both languages and for every second of the countdown, so Home and
                Continue don't move (D-128). */}
            <SameWidth
              shown={
                <>
                  {strings.practice.continue}
                  {counting && <span aria-hidden="true">{` · ${left}`}</span>}
                </>
              }
              // Room for the countdown whenever there is one, also once it has stopped (and when
              // a language switch starts it again), so the button never changes width (D-129).
              others={[en.practice.continue, he.practice.continue].map((label) =>
                seconds > 0 ? `${label} · ${'8'.repeat(String(seconds).length)}` : label,
              )}
            />
            {counting && (
              // The time left, draining across the button (not with "reduce motion").
              <span
                aria-hidden="true"
                className="countdown-fill"
                style={{
                  animationDuration: `${seconds}s`,
                  animationPlayState: running ? 'running' : 'paused',
                }}
              />
            )}
          </Button3D>
          <span className="lbtn__caption">
            <SameWidth
              shown={strings.practice.continueCaption}
              others={[en.practice.continueCaption, he.practice.continueCaption]}
            />
          </span>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {counting ? strings.practice.continuingIn(seconds) : ''}
      </p>
      <BackToLastCard onBack={onBack} />
    </section>
  );
}

/** End of practice (PRD FR-L32). "New practice" starts the next practice with the same choices. */
export function Summary({
  summary,
  isGuest,
  onNewPractice,
  onHome,
  onBack,
  celebrate,
  onCelebrated,
  starting = false,
  newPracticeDisabled = false,
  startingLabel,
  error = null,
  offerSignIn = false,
  turnstileRef,
  terms,
}: {
  summary: ReturnType<typeof practiceSummary>;
  /** The terms behind "Already knew" and "Learned here": their tiles open the lists (D-178). */
  terms?: SummaryTermLists;
  isGuest: boolean;
  onNewPractice: () => void;
  onHome: () => void;
  onBack: () => void;
  /** First time on the summary in this practice: celebrate. Later visits (after Back) don't. */
  celebrate: boolean;
  onCelebrated: () => void;
  /** The next practice is being started (New practice). */
  starting?: boolean;
  /** Not ready to start the next practice yet (its settings are loading). */
  newPracticeDisabled?: boolean;
  startingLabel?: string;
  /** Why the next practice couldn't start (shown under the buttons). */
  error?: string | null;
  /** A guest reached the daily limit: Sign in under the message (D-191). */
  offerSignIn?: boolean;
  /** Where a guest's interactive security check may appear. */
  turnstileRef?: Ref<HTMLDivElement>;
}) {
  const focusRef = useFocusOnMount<HTMLButtonElement>();
  // The celebration (FR-L32a), once per practice: confetti (not with "reduce motion") and applause
  // (if sound is on), then the crown flies onto the card. On later visits the crown just sits there.
  const [first] = useState(celebrate);
  const [motion] = useState(motionAllowed);
  const [sound] = useSoundSetting();
  useApplause(sound && first);
  const [crown, setCrown] = useState<'none' | 'fly' | 'sit'>(first && motion ? 'none' : 'sit');
  const [invite, setInvite] = useState(false);
  useEffect(() => {
    if (!first) return;
    onCelebrated();
    writeFlag('local', PRACTICE_DONE_KEY);
    if (!motion) return;
    const id = window.setTimeout(() => setCrown('fly'), CELEBRATION_MS);
    return () => window.clearTimeout(id);
    // Runs once, when the summary appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The term tiles press themselves, a hint that they can be tapped (D-180), and keep doing it every
  // few seconds (D-181). Not with "reduce motion".
  useEffect(() => {
    if (!motion) return;
    const id = window.setTimeout(
      () => setInvite(true),
      first ? TILE_INVITE_MS : TILE_INVITE_AGAIN_MS,
    );
    return () => window.clearTimeout(id);
  }, [first, motion]);
  const [list, setList] = useState<'learned' | 'alreadyKnew' | null>(null);
  // The lists open over the tiles, just under the headline (D-182).
  const statsRef = useRef<HTMLDListElement>(null);
  const tiles = useRef<Partial<Record<'learned' | 'alreadyKnew', HTMLButtonElement | null>>>({});
  const closeList = () => {
    // Back on the tile it came from (a tap doesn't focus a button everywhere, e.g. Safari).
    if (list) tiles.current[list]?.focus();
    setList(null);
  };
  const stats = [
    [strings.summary.cards, summary.totalCards, null],
    [strings.summary.rounds, summary.rounds, null],
    [strings.summary.alreadyKnew, summary.alreadyKnew, 'alreadyKnew'],
    [strings.summary.learnedHere, summary.learnedHere, 'learned'],
  ] as const;
  return (
    <section className="glass relative m-auto flex w-full max-w-lg flex-col items-center gap-6 px-6 py-10 text-center">
      {crown !== 'none' && <Crown fly={crown === 'fly'} />}
      <h1 className="text-3xl font-bold tracking-tight">{strings.summary.title}</h1>
      <dl ref={statsRef} className="grid w-full max-w-md grid-cols-2 gap-3">
        {stats.map(([label, value, opens]) => {
          // "Already knew" and "Learned here" open their terms (D-178), when there are any.
          const tappable = opens !== null && terms !== undefined && terms[opens].length > 0;
          return (
            <div
              key={label}
              data-testid={tappable ? 'summary-tile' : undefined}
              className={`relative rounded-[16px] p-4 ${
                tappable ? `summary-tile ${invite ? 'summary-tile--invite' : ''}` : 'bg-white/5'
              }`}
            >
              {/* A button's look (D-180): accent edge, a ledge it presses into, the chevron in a dot. */}
              <dt
                className={`flex items-center justify-center gap-1.5 text-sm ${tappable ? 'text-text' : 'text-muted'}`}
              >
                {label}
                {tappable && (
                  <span aria-hidden="true" className="summary-tile__chevron">
                    <ChevronIcon />
                  </span>
                )}
              </dt>
              <dd className="text-4xl font-bold">{value}</dd>
              {tappable && (
                <button
                  ref={(el) => {
                    tiles.current[opens] = el;
                  }}
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={strings.summary.showTerms(label, value)}
                  onClick={() => setList(opens)}
                  className="absolute inset-0 rounded-[16px] focus-visible:outline-2 focus-visible:outline-accent"
                />
              )}
            </div>
          );
        })}
      </dl>
      {isGuest && (
        <button
          type="button"
          className="text-accent underline-offset-2 hover:underline"
          onClick={startGoogleSignIn}
        >
          {strings.summary.guestNote}
        </button>
      )}
      {/* Home on the left and New practice on the right in every language, Hebrew too (D-088). */}
      <div className="flex gap-3 rtl:flex-row-reverse">
        <Button3D
          variant="stop"
          onClick={onHome}
          aria-label={strings.summary.home}
          title={strings.summary.home}
        >
          {/* A house, not the word (D-086). */}
          <HomeIcon className="h-6 w-6" />
        </Button3D>
        {offerSignIn ? (
          // Today's guest practices are used (D-191): New practice would only be refused again.
          <Button3D onClick={startGoogleSignIn}>{strings.nav.signIn}</Button3D>
        ) : (
          <Button3D
            ref={focusRef}
            onClick={onNewPractice}
            disabled={starting || newPracticeDisabled}
          >
            {/* As wide in both languages, so Home and New practice don't move when switching (D-128). */}
            <SameWidth
              shown={starting && startingLabel ? startingLabel : strings.summary.newPractice}
              others={[en.summary.newPractice, he.summary.newPractice]}
            />
          </Button3D>
        )}
      </div>
      {turnstileRef && <div ref={turnstileRef} className="flex justify-center empty:hidden" />}
      {error && (
        <p role="alert" className="max-w-md text-sm text-dontknow">
          {error}
        </p>
      )}
      {/* Laid out as in English in every language (D-130); the sound switch is in the top bar. */}
      <div dir="ltr" className="flex flex-wrap items-center justify-center gap-2">
        <BackToLastCard onBack={onBack} />
      </div>
      {first && motion && <Confetti />}
      {list && terms && (
        <SummaryTermsPanel
          title={list === 'learned' ? strings.summary.learnedHere : strings.summary.alreadyKnew}
          terms={terms[list]}
          showRounds={list === 'learned'}
          onClose={closeList}
          anchor={statsRef}
        />
      )}
    </section>
  );
}

/** "← Back to the last card" on the break between rounds and the summary (PRD FR-L29a). */
/** The arrow points left and comes first in every language (D-130). */
function BackToLastCard({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      dir="ltr"
      onClick={onBack}
      className="flex min-h-11 items-center gap-1.5 rounded-[10px] px-3 text-muted hover:text-text"
    >
      <span aria-hidden="true">←</span>{' '}
      <SameWidth
        shown={strings.practice.backToCard}
        others={[en.practice.backToCard, he.practice.backToCard]}
      />
    </button>
  );
}

/**
 * "⌨ Keyboard shortcuts" in the practice header (PRD FR-L34): a small popover, desktop only. `K` (the
 * green "Never show again") is listed only for signed-in learners (D-042).
 */
export function ShortcutsMenu({ signedIn = false }: { signedIn?: boolean }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // Esc closes the popover first; otherwise it would stop the practice.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <div className="relative hidden md:block">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className="flex min-h-11 items-center gap-3 rounded-[12px] px-2 text-[1.05rem] font-medium text-[#b9a6ff] hover:text-text"
      >
        <span className="flex h-7 w-9 items-center justify-center rounded-md bg-[#b9a6ff] text-bg [&_svg]:h-6 [&_svg]:w-6">
          <KeyboardIcon />
        </span>
        {strings.practice.shortcutsTitle}
      </button>
      {open && (
        <div id={panelId} className="glass absolute end-0 z-30 mt-2 w-64 p-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {strings.practice.shortcuts
              .filter(([key]) => signedIn || key !== 'K')
              .map(([key, action]) => (
                <div key={key} className="contents">
                  <dt>
                    <kbd className="rounded-md bg-white/10 px-2 py-0.5 font-sans text-xs font-semibold">
                      {key}
                    </kbd>
                  </dt>
                  <dd className="text-muted">
                    <ButtonText text={action} />
                  </dd>
                </div>
              ))}
          </dl>
        </div>
      )}
    </div>
  );
}
