import type { AdminLanguage, AdminTerm, AdminTopic } from '@myvocab/contracts';
import type { CardSide } from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { ApiError } from '../../lib/api';
import { adminStrings as s } from '../../strings-admin';
import type { CardView } from '../practice/card-view';
import { FlipCard } from '../practice/FlipCard';
import { adminApi } from './admin-api';
import { PHONE_CARD_HEIGHT, PHONE_CARD_WIDTH, PhoneFrame } from './PhoneFrame';
import { useCatalog } from './term-parts';
import { ErrorState, Loading } from './ui';

/** What the term editor and the old one (D-242) share. */

/** Refused because the term or a meaning was changed elsewhere meanwhile. */
export const isStale = (e: unknown) =>
  e instanceof ApiError &&
  e.code === 'CONFLICT' &&
  (e.details as { reason?: string } | undefined)?.reason === 'stale';

/** The term in the address, with the languages and topics, once they are loaded. */
export function TermPage({
  children,
}: {
  children: (term: AdminTerm, languages: AdminLanguage[], topics: AdminTopic[]) => ReactNode;
}) {
  const id = useParams().id ?? '';
  const termQuery = useQuery({
    queryKey: ['admin', 'term', id],
    queryFn: () => adminApi.term(id),
    enabled: id.length > 0,
  });
  const catalog = useCatalog();
  if (termQuery.isError) {
    const notFound =
      termQuery.error instanceof ApiError &&
      (termQuery.error.status === 404 || termQuery.error.status === 400);
    return notFound ? (
      <div className="flex flex-col gap-3">
        <p>{s.editor.notFound}</p>
        <Link to="/admin/terms" className="text-accent">
          ← {s.editor.back}
        </Link>
      </div>
    ) : (
      <ErrorState onRetry={() => void termQuery.refetch()} />
    );
  }
  if (!termQuery.data || !catalog.ready) return <Loading />;
  return children(termQuery.data, catalog.languages, catalog.topics);
}

/** Kept with the history entry when one term's editor opens another: the "← Back to …" link. */
type FromTerm = { termId: string; text: string; lang: string };

const termPath = (termId: string, old: boolean) => `/admin/terms/${termId}${old ? '/old' : ''}`;

/** A link to another term's editor (the same one) that remembers the term it was opened from. */
export function TermLink({
  old = false,
  from,
  termId,
  className,
  label,
  title,
  children,
}: {
  old?: boolean;
  from: { termId: string; text: string; lang: string };
  termId: string;
  className?: string;
  label?: string;
  title?: string;
  children: ReactNode;
}) {
  const state: { from: FromTerm } = {
    from: { termId: from.termId, text: from.text, lang: from.lang },
  };
  return (
    <Link
      to={termPath(termId, old)}
      state={state}
      aria-label={label}
      title={title}
      className={className}
    >
      {children}
    </Link>
  );
}

/**
 * The links above a term: back to where it was opened from, and to the same term in the other
 * editor (D-242). That one takes this page's place in the history, so "← Back" still leads back.
 */
export function EditorLinks({ term, old = false }: { term: AdminTerm; old?: boolean }) {
  const navigate = useNavigate();
  const state = useLocation().state as { from?: FromTerm } | null;
  // Opened from another term's editor: a way straight back to it (the browser's Back does the same).
  const from = state?.from;
  const back = useBackFrom();
  return (
    <>
      {/* Opened from the Terms list: back to it as it was left (its filters, its page),
          instead of "All terms"; from another page (Quick add): both (D-157). */}
      {back?.path === '/admin/terms' ? (
        <BackLink text={s.nav.backTo(back.label)} />
      ) : (
        <Link to="/admin/terms" className="text-accent">
          ← {s.editor.back}
        </Link>
      )}
      {back && back.path !== '/admin/terms' && <BackLink text={s.nav.backTo(back.label)} />}
      {from && (
        <button
          type="button"
          className="cursor-pointer text-accent"
          onClick={() => void navigate(-1)}
        >
          <span aria-hidden="true">←</span> {s.editor.backTo}
          <bdi lang={from.lang}>{from.text}</bdi>
          {s.editor.backToEnd}
        </button>
      )}
      <Link
        to={termPath(term.termId, !old)}
        state={state}
        replace
        className="text-muted underline underline-offset-3 hover:text-accent"
      >
        {old ? s.editor.newEditor : s.editor.oldEditor}
      </Link>
    </>
  );
}

/**
 * With unsaved changes, a move to another page in the app asks first (our dialog, from the
 * returned blocker); closing the tab or reloading gets the browser's own question (D-147).
 */
export function useLeaveGuard(active: boolean, skip: { current: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      active &&
      !skip.current &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search),
  );
  useEffect(() => {
    if (!active) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [active]);
  return blocker;
}

/** Side by side when both sides fit at least at this scale; otherwise one above the other. */
const SIDE_BY_SIDE_MIN_SCALE = 0.6;
const SIDES_GAP = 16;
/** More than a scrollbar's width (about 17 px on Windows): see PreviewSides. */
const GROW_SLACK_PX = 24;
/** How long both frames show the card's start (front, hints covered) before the reveal. */
const REVEAL_DELAY_MS = 350;

/**
 * The card's front and back, both drawn at once (D-141), each in a phone-sized frame exactly as in
 * a practice, scaled to the column: side by side when there is room, else one above the other.
 * Both start as a new card does; then, together, the back frame flips to the back and the front's
 * cover dissolves, so everything on the card is visible and each frame shows which side it is. It
 * plays once per answer language; edits change the card without replaying it.
 */
export function PreviewSides({
  card,
  quiet = false,
}: {
  card: CardView;
  /** "Front" and "Back" in the muted colour: yellow is for warnings there (D-242). */
  quiet?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const box = useCallback((el: HTMLDivElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Shrink at once; grow only by more than a scrollbar's width. Otherwise a scrollbar that
    // comes when the cards grow and goes when they shrink makes them shake (D-141).
    const observer = new ResizeObserver(() =>
      setWidth((prev) => {
        const next = el.clientWidth;
        return prev === 0 || next < prev || next > prev + GROW_SLACK_PX ? next : prev;
      }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const pairScale = (width - SIDES_GAP) / (2 * PHONE_CARD_WIDTH);
  const sideBySide = width === 0 || pairScale >= SIDE_BY_SIDE_MIN_SCALE;
  const scale = width === 0 ? 1 : Math.min(1, sideBySide ? pairScale : width / PHONE_CARD_WIDTH);
  const noop = () => undefined;
  // Both frames drawn and styled, then a moment later the reveal; the front's hints can then be
  // covered and uncovered again with a tap, as in a practice.
  const [ready, setReady] = useState<ReadonlySet<CardSide>>(new Set());
  const [revealed, setRevealed] = useState(false);
  const [hintsOpen, setHintsOpen] = useState(false);
  useEffect(() => {
    if (revealed || ready.size < 2) return;
    const id = window.setTimeout(() => {
      setRevealed(true);
      setHintsOpen(true);
    }, REVEAL_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [ready, revealed]);
  return (
    <div ref={box} className={`flex gap-4 ${sideBySide ? 'flex-row items-start' : 'flex-col'}`}>
      {(['front', 'back'] as const).map((side) => (
        <figure key={side} className="m-0 flex flex-col gap-1.5">
          <figcaption className={`text-sm ${quiet ? 'text-muted' : 'font-semibold text-hint'}`}>
            {side === 'front' ? s.editor.previewFront : s.editor.previewBack}
          </figcaption>
          <PhoneFrame
            title={side === 'front' ? s.editor.previewFront : s.editor.previewBack}
            scale={scale}
            onReady={() => setReady((r) => new Set(r).add(side))}
          >
            <div
              className="preview-side relative flex flex-col"
              style={{ height: PHONE_CARD_HEIGHT }}
              data-testid={`preview-${side}`}
            >
              {side === 'front' ? (
                <FlipCard
                  card={card}
                  side="front"
                  hintsShown={hintsOpen}
                  onToggleHints={() => setHintsOpen((open) => !open)}
                  coverLearned
                  onFlip={noop}
                />
              ) : (
                <FlipCard
                  card={card}
                  side={revealed ? 'back' : 'front'}
                  hintsShown={false}
                  onFlip={noop}
                />
              )}
            </div>
          </PhoneFrame>
        </figure>
      ))}
    </div>
  );
}
