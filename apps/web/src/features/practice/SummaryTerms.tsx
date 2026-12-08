import type { KnownMark } from '@myvocab/core';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { strings } from '../../strings';
import type { CardView } from './card-view';

/** One term in a summary list (D-178): its text, the round it was known in, and its meanings. */
export type SummaryTerm = {
  id: string;
  text: string;
  round: number;
  /**
   * One line per meaning (D-179): its translations, comma-separated, or its gloss on a
   * same-language card (or when a meaning has no translation).
   */
  meanings: string[];
  card: CardView;
};

export type SummaryTermLists = { learned: SummaryTerm[]; alreadyKnew: SummaryTerm[] };

function meaningLines(card: CardView): string[] {
  return card.back.meanings.flatMap((m) => {
    const line =
      card.back.kind === 'translation' && m.translations.length > 0
        ? m.translations.join(', ')
        : m.gloss;
    return line ? [line] : [];
  });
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
    return card ? [{ id, text: card.front.text, round, meanings: meaningLines(card), card }] : [];
  });
  return {
    alreadyKnew: terms.filter((t) => t.round === 1),
    learned: terms.filter((t) => t.round > 1).sort((a, b) => a.round - b.round),
  };
}

/**
 * The list of terms over the summary (D-178): terms only, each opening its meanings on a tap
 * (one at a time); "Learned here" shows the round each was learned in. Esc, the ✕ or a tap outside
 * closes it, and the focus goes back to the tile.
 */
export function SummaryTermsPanel({
  title,
  terms,
  showRounds,
  onClose,
  anchor,
}: {
  title: string;
  terms: SummaryTerm[];
  showRounds: boolean;
  onClose: () => void;
  /**
   * Where the panel starts (D-182): its top and sides line up with this element (the summary's
   * tiles, just under the headline), whatever the number of terms; a long list scrolls inside it.
   */
  anchor?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Follows the tiles if the screen is resized, turned or scrolled.
  useLayoutEffect(() => {
    const el = anchor?.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const top = Math.max(16, r.top);
      setPlace({
        position: 'fixed',
        top,
        left: r.left,
        width: r.width,
        maxHeight: Math.max(160, window.innerHeight - top - 16),
      });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [anchor]);

  // The focus starts on the ✕; the summary puts it back on the tile when the panel closes.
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
    <div
      className={`fixed inset-0 z-50 ${anchor ? '' : 'flex items-end justify-center p-4 md:items-center'}`}
    >
      {/* A tap outside closes it (the keyboard has Esc and the ✕). */}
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
        style={place ?? undefined}
        className={`flex flex-col rounded-[16px] border border-border bg-surface text-start shadow-[var(--card-shadow)] ${
          anchor ? '' : 'relative max-h-[75dvh] w-full max-w-md'
        }`}
      >
        <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
          <h2 id={titleId} className="text-lg font-semibold">
            {title} · {terms.length}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            // An ✕, not the word (D-183); its name stays "Close" for screen readers.
            aria-label={strings.summary.close}
            title={strings.summary.close}
            className="-me-2 flex min-h-11 min-w-11 items-center justify-center rounded-full text-lg text-muted hover:text-text"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <p className="px-5 pb-2 text-sm text-muted">{strings.summary.tapForMeaning}</p>
        <ul className="min-h-0 overflow-y-auto px-3 pb-3" data-testid="summary-terms">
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
                  {/* The term's row follows the term's language (D-224): an English term starts on the
                      left in the Hebrew app too, its round on the other side. */}
                  <span
                    dir={t.card.direction.sourceDir}
                    className="flex items-center justify-between gap-3"
                    data-testid="summary-term-row"
                  >
                    <span
                      lang={t.card.direction.langSource}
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
                    // Stacked, numbered as on the card back when there are two or more (D-179).
                    <span
                      lang={t.card.direction.langTarget}
                      dir={t.card.direction.targetDir}
                      className="mt-1 flex flex-col gap-0.5 text-accent"
                      data-testid="summary-term-answer"
                    >
                      {t.meanings.length === 0 && <span>—</span>}
                      {t.meanings.map((line, i) => (
                        <span key={i} data-testid="summary-term-meaning">
                          {t.meanings.length > 1 && (
                            <span className="me-2 opacity-60">{i + 1}.</span>
                          )}
                          {line}
                        </span>
                      ))}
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
