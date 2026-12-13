import { useState, type CSSProperties, type ReactNode } from 'react';
import { CheckIcon, LockIcon } from '../components/Icons';
import { SameText } from '../components/SameText';
import { startGoogleSignIn } from '../lib/session';
import { readJson, writeJson } from '../lib/storage';
import { strings } from '../strings';

const HEADING = 'mb-3 text-lg font-semibold';

/**
 * The three answer buttons as they look in a practice, in its order (red, orange, green, the same
 * in every language, D-096, D-100), each with what it does. A guest's green one is locked (D-042).
 */
export function AfterEachCard({ isGuest }: { isGuest: boolean }) {
  const p = strings.practice;
  const rows = [
    {
      kind: 'dontknow',
      label: p.dontKnow,
      caption: (s: typeof strings) => s.practice.dontKnowCaption,
    },
    { kind: 'again', label: p.know, caption: (s: typeof strings) => s.practice.againCaption },
    { kind: 'know', label: p.know, caption: (s: typeof strings) => s.practice.knowCaption },
  ] as const;
  return (
    <section aria-labelledby="after-card">
      {/* As tall in every language: it wraps on narrow screens in one and not the other (D-201). */}
      <h3 id="after-card" className={HEADING}>
        <SameText of={(s) => s.landing.afterCard} />
      </h3>
      <ul dir="ltr" className="grid grid-cols-3 gap-2.5 text-center">
        {rows.map(({ kind, label, caption }) => {
          const locked = isGuest && kind === 'know';
          return (
            <li key={kind} className="relative">
              <span
                dir="auto"
                className={`mini-btn mini-btn--${kind} ${locked ? 'is-locked' : ''}`}
              >
                {label}
              </span>
              {/* Beside the darkened button, not in it, so it stays bright. */}
              {locked && (
                <span className="lock-badge mini-btn__lock">
                  <LockIcon />
                </span>
              )}
              <span dir="auto" className="mt-2.5 block text-[0.8125rem] leading-snug text-muted">
                <SameText of={caption} />
                {locked && <span className="sr-only"> ({p.signInToEnable})</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How many cards the example's rounds have: only those not known yet come back. */
const ROUNDS = [5, 3, 1];

function Pile({
  cards,
  done = false,
  children,
}: {
  cards: number;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <span aria-hidden="true" className={`pile ${done ? 'pile--done' : ''}`}>
      {Array.from({ length: cards }, (_, i) => (
        <span key={i} className="pile__card" style={{ '--i': i } as CSSProperties}>
          {i === cards - 1 && children}
        </span>
      ))}
    </span>
  );
}

/** The practice loop: a pile that gets smaller every round, until all its cards are known. */
export function AfterEachRound() {
  return (
    <section aria-labelledby="after-round">
      <h3 id="after-round" className={HEADING}>
        {strings.landing.afterRound}
      </h3>
      <ol className="grid grid-cols-4 gap-2 text-center text-[0.8125rem] leading-snug text-muted">
        {ROUNDS.map((cards, i) => (
          <li key={cards}>
            <Pile cards={cards}>{cards}</Pile>
            {strings.practice.roundDot(i + 1)}
            <span className="sr-only">: {strings.setup.cards(cards)}</span>
          </li>
        ))}
        <li>
          <Pile cards={1} done>
            <CheckIcon />
          </Pile>
          {strings.landing.allKnown}
        </li>
      </ol>
      <p className="mt-3 text-[0.9375rem] text-muted">
        <SameText of={(s) => s.landing.afterRoundNote} />
      </p>
    </section>
  );
}

/** What signing in adds (FR-L9), after a guest has seen how a practice works. */
export function SignInPanel({ total, maxCards }: { total: number; maxCards: number }) {
  const all = total.toLocaleString('en-US');
  const gains = [
    (s: typeof strings) => s.landing.gainKnown,
    (s: typeof strings) => s.landing.gainTopics(all, maxCards),
    (s: typeof strings) => s.landing.gainSaved,
  ];
  return (
    <section
      aria-labelledby="sign-in-more"
      className="rounded-[18px] border border-border bg-surface p-4 md:p-5"
    >
      <h2 id="sign-in-more" className={HEADING}>
        {strings.landing.signInMore}
      </h2>
      <ul className="mb-4 space-y-2 text-[0.9375rem] text-muted">
        {gains.map((of, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="mt-0.5 size-[18px] shrink-0 text-accent">
              <CheckIcon />
            </span>
            <SameText of={of} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={startGoogleSignIn}
        className="min-h-12 w-full rounded-[10px] border border-accent px-4 font-semibold transition-colors hover:bg-surface-2"
      >
        {strings.nav.signIn}
      </button>
    </section>
  );
}

const OPEN_KEY = 'myvocab.howItWorksOpen';
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';

/** A learner's "How it works": folded at first; this device remembers whether it was left open. */
export function HowItWorks() {
  const [open, setOpen] = useState(() => readJson('local', OPEN_KEY, isBoolean) ?? false);
  return (
    <details
      className="how-fold border-t border-border"
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open;
        if (now === open) return;
        setOpen(now);
        writeJson('local', OPEN_KEY, now);
      }}
    >
      <summary className="flex min-h-12 cursor-pointer items-center justify-between text-muted transition-colors hover:text-text">
        {strings.landing.howItWorks}
      </summary>
      <div className="space-y-8 pt-2 pb-2">
        <AfterEachCard isGuest={false} />
        <AfterEachRound />
      </div>
    </details>
  );
}
