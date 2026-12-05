import type { KnownMark } from '@myvocab/core';
import { useEffect, useId, useRef, useState } from 'react';
import { strings } from '../../strings';
import type { CardView } from './card-view';

/** One term in a summary list (D-178): its text, the round it was known in, and its main answer. */
export type SummaryTerm = {
  id: string;
  text: string;
  round: number;
  /** The first meaning's first translation, or its gloss on a same-language card. */
  answer: string | null;
  card: CardView;
};

export type SummaryTermLists = { learned: SummaryTerm[]; alreadyKnew: SummaryTerm[] };

function mainAnswer(card: CardView): string | null {
  const first = card.back.meanings[0];
  if (!first) return null;
  if (card.back.kind === 'translation') return first.translations[0] ?? first.gloss;
  return first.gloss;
}

/**
 * The terms behind "Already knew" (known in round 1) and "Learned here" (round 2 on), in the
 * order they were known; "Learned here" by round, so the hardest come last.
 */
export function summaryTerms(
  known: readonly KnownMark<string>[],
  cards: ReadonlyMap<string, CardView>,
): SummaryTermLists {
  const terms = known.flatMap(({ id, round }) => {
    const card = cards.get(id);
    return card ? [{ id, text: card.front.text, round, answer: mainAnswer(card), card }] : [];
  });
  return {
    alreadyKnew: terms.filter((t) => t.round === 1),
    learned: terms.filter((t) => t.round > 1).sort((a, b) => a.round - b.round),
  };
}

/**
 * The list of terms over the summary (D-178): terms only, each opening its main answer on a tap
 * (one at a time); "Learned here" shows the round each was learned in. Esc, Close or a tap outside
 * closes it, and the focus goes back to the tile.
 */
export function SummaryTermsPanel({
  title,
  terms,
  showRounds,
  onClose,
}: {
  title: string;
  terms: SummaryTerm[];
  showRounds: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<string | null>(null);

  // The focus starts on Close; the summary puts it back on the tile when the panel closes.
  useEffect(() => closeRef.current?.focus(), []);

  // Keys stay inside the panel: Esc closes it, Tab cycles its buttons, and the practice's own
  // shortcuts (Back on the arrows, Enter) don't act behind it (they listen on the window).
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = panel.querySelectorAll<HTMLElement>('button');
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener('keydown', onKeyDown);
    return () => panel.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 md:items-center">
      {/* A tap outside closes it (the keyboard has Esc and Close). */}
      <button
        type="button"
        tabIndex={-1}
        aria-label={strings.summary.close}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/60"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex max-h-[75dvh] w-full text-start max-w-md flex-col rounded-[16px] border border-border bg-surface shadow-[var(--card-shadow)]"
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 id={titleId} className="text-lg font-semibold">
            {title} · {terms.length}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-[10px] px-3 text-muted hover:text-text"
          >
            {strings.summary.close}
          </button>
        </div>
        <p className="px-5 pb-2 text-sm text-muted">{strings.summary.tapForMeaning}</p>
        <ul className="overflow-y-auto px-3 pb-3" data-testid="summary-terms">
          {terms.map((t) => {
            const shown = open === t.id;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? null : t.id)}
                  className="flex min-h-11 w-full flex-col items-stretch rounded-[10px] px-2 py-2 text-start hover:bg-white/5"
                >
                  <span className="flex items-center justify-between gap-3">
                    <span
                      lang={t.card.direction.langSource}
                      dir={t.card.direction.sourceDir}
                      className="min-w-0 font-medium break-words"
                    >
                      {t.text}
                    </span>
                    {showRounds && (
                      <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-xs text-muted">
                        {strings.summary.learnedInRound(t.round)}
                      </span>
                    )}
                  </span>
                  {shown && (
                    <span
                      lang={t.card.direction.langTarget}
                      dir={t.card.direction.targetDir}
                      className="mt-1 text-accent"
                      data-testid="summary-term-answer"
                    >
                      {t.answer ?? '—'}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
