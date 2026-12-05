import { parseEmphasis, type CardAnswer, type CardSide } from '@myvocab/core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { BookmarkIcon, FlipIcon, LockIcon } from '../../components/Icons';
import { PracticeButton } from './ButtonBar';
import { strings } from '../../strings';
import { en, type Strings } from '../../strings.en';
import { he } from '../../strings.he';
import { HintsArea } from './HintsArea';
import { HintsCover } from './HintsCover';
import type { BookmarkState, CardView } from './card-view';

/**
 * The "Clicked: …" chip on a card reached with Back (FR-L29a, D-049): short, its colour tells the
 * two Knows apart; the orange one's caption is there for screen readers only.
 */
// A function, not a constant: it must read the strings of the language active now (D-080).
const chips = (): Record<CardAnswer, { color: string; text: string; extra?: string }> => ({
  know: { color: 'text-know', text: strings.card.answeredKnow },
  knowAgain: {
    color: 'text-again',
    text: strings.card.answeredKnowAgainShort,
    extra: strings.card.answeredKnowAgainExtra,
  },
  dontKnow: { color: 'text-dontknow', text: strings.card.answeredDontKnow },
});

/** The smallest size the main text may shrink to (D-095). */
const MIN_FIT_PX = 12;

/**
 * Shrinks the text of a card's upper part until it fits above the line, which sits at the card's
 * middle (D-095): sets `--fit` (1 = full size) on the part, which every size in it is multiplied
 * by. The element marked `data-fit-main` must not go below MIN_FIT_PX. Runs again when the card
 * changes size, the fonts arrive, or its text changes (the admin preview changes a card in place
 * as it is typed, D-155).
 */
function useFitText(part: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = part.current;
    if (!el) return;
    const fits = () =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    const fit = () => {
      el.style.setProperty('--fit', '1');
      if (el.clientHeight === 0 || fits()) return;
      const main = el.querySelector<HTMLElement>('[data-fit-main]');
      const full = main ? parseFloat(getComputedStyle(main).fontSize) : 0;
      let lo = full > 0 ? Math.min(1, MIN_FIT_PX / full) : 0.3;
      let hi = 1;
      // Halve the range a few times: the largest size that fits, to within about 1%.
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        el.style.setProperty('--fit', String(mid));
        if (fits()) lo = mid;
        else hi = mid;
      }
      el.style.setProperty('--fit', String(lo));
    };
    fit();
    // The card's own document: the admin preview draws it inside a phone-sized frame (D-141).
    void el.ownerDocument.fonts?.ready.then(fit);
    // New or changed text keeps the part's size (it is fixed), so watch the text itself too; only
    // the content, not attributes: fitting sets --fit on the part's style.
    const changed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(fit);
    changed?.observe(el, { childList: true, subtree: true, characterData: true });
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resized?.observe(el);
    return () => {
      changed?.disconnect();
      resized?.disconnect();
    };
  }, [part]);
}

/** The answer's labels, in the answer's language (D-097): Hebrew for a Hebrew answer, else English. */
type AnswerLabels = Strings['card'];
const answerLabels = (lang: string): AnswerLabels => (lang === 'he' ? he.card : en.card);

/**
 * One line of the card back (D-097): its label at the start (right for Hebrew), then its text; the
 * meaning's number goes before the first line of each meaning when there are two or more. Both
 * cells sit in the answer's two-column grid; this wrapper only carries the size, colour and test id.
 */
function Line(props: {
  label: string;
  text: string;
  number?: number | null;
  card: CardView;
  className: string;
  muted?: boolean;
  testId?: string;
  /** The main answer: shrinking to fit stops when its text reaches the smallest size (D-095). */
  main?: boolean;
}) {
  const { label, text, number, card, className, muted, testId, main } = props;
  return (
    <div className={`contents ${className}`} data-testid={testId} data-fit-main={main || undefined}>
      <p className={`flip-card__label ${muted ? 'text-muted' : 'text-accent'}`}>{label}</p>
      {/* Spacing in em, so it shrinks with the text (D-095). */}
      <p lang={card.direction.langTarget} dir={card.direction.targetDir} className="leading-snug">
        {number !== null && number !== undefined && (
          <span className="me-2 opacity-60">{number}.</span>
        )}
        {text}
      </p>
    </div>
  );
}

const MAIN_SIZE = 'text-[calc(var(--fit,1)*clamp(1.75rem,5.5vw,3.25rem))] font-bold';
const SECOND_SIZE =
  'text-[calc(var(--fit,1)*1.25rem)] font-semibold text-text md:text-[calc(var(--fit,1)*1.5rem)]';
const LONG_SIZE =
  'text-[calc(var(--fit,1)*1.125rem)] font-semibold md:text-[calc(var(--fit,1)*1.25rem)]';

/**
 * The card back (PRD §9.3): for each meaning in order, its translations and its gloss in the
 * target language (numbered when two or more); then "Literally" for a translation card. An
 * gloss card (same language) shows the glosses.
 */
function Back({ card, tid }: { card: CardView; tid: (id: string) => string | undefined }) {
  const labels = answerLabels(card.direction.langTarget);
  const { back } = card;
  const numbered = back.meanings.length > 1;
  const long = back.meanings.some((m) => (m.gloss?.length ?? 0) > 60);
  // The first line on the card is the main one: shrinking to fit stops at its smallest size.
  const mainMeaning = back.meanings.findIndex(
    (m) => (back.kind === 'translation' && m.translations.length > 0) || m.gloss,
  );
  return (
    <div className="flip-card__answer">
      {back.meanings.map((m, i) => {
        const number = numbered ? i + 1 : null;
        const hasTranslation = back.kind === 'translation' && m.translations.length > 0;
        return (
          <div key={i} className="contents" data-testid={tid(`back-meaning-${i + 1}`)}>
            {hasTranslation && (
              <Line
                label={
                  back.literalSameAsTranslation ? labels.translationAlsoLiteral : labels.translation
                }
                text={m.translations.join(', ')}
                number={number}
                card={card}
                main={i === mainMeaning}
                className={MAIN_SIZE}
              />
            )}
            {m.gloss && (
              <Line
                testId={tid(`gloss-${i + 1}`)}
                label={labels.gloss}
                text={m.gloss}
                number={hasTranslation ? null : number}
                card={card}
                main={i === mainMeaning && !hasTranslation}
                className={back.kind === 'translation' ? SECOND_SIZE : long ? LONG_SIZE : MAIN_SIZE}
              />
            )}
          </div>
        );
      })}
      {back.kind === 'translation' && back.literal.length > 0 && (
        <Line
          testId={tid('literal')}
          label={labels.literal}
          text={back.literal.join(', ')}
          card={card}
          muted
          className="text-[calc(var(--fit,1)*1rem)] text-muted md:text-[calc(var(--fit,1)*1.125rem)]"
        />
      )}
    </div>
  );
}

const hasExtras = (card: CardView) =>
  card.extras.some((e) => e.hints.length > 0 || e.synonyms.length > 0);

/** One meaning's synonyms, then its hint sentences after a gap (D-050). */
function MeaningExtras({ hints, synonyms }: { hints: string[]; synonyms: string[] }) {
  return (
    <>
      {synonyms.length > 0 && (
        <p>
          {/* The label a little brighter than the muted text around it. It is UI text inside a
              line in the content's direction: isolated, with the colon outside it (D-080). */}
          <bdi lang={strings.locale.lang} className="font-medium text-[#cdc6e6]">
            {strings.card.synonyms}
          </bdi>
          : {synonyms.join(', ')}
        </p>
      )}
      {hints.length > 0 && (
        // After synonyms, a gap: one empty line on desktop, a tighter 1rem on phones (D-051).
        <ul
          className={`space-y-1 ${synonyms.length > 0 ? 'pt-2 md:pt-5' : ''}`}
          aria-label={strings.card.hints}
        >
          {hints.map((h) => (
            <li key={h} className="flex gap-2">
              <span aria-hidden="true">•</span>
              <span>
                {/* `**word**` is bold (D-143); the rest stays plain text. */}
                {parseEmphasis(h).map((part, i) =>
                  part.bold ? (
                    <strong key={i} className="font-semibold text-text">
                      {part.text}
                    </strong>
                  ) : (
                    part.text
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The hints area: each meaning's hints and synonyms, numbered like the card back when 2+. */
function Extras({ card }: { card: CardView }) {
  if (!hasExtras(card)) return <p className="text-muted">{strings.card.noHints}</p>;
  const numbered = card.back.meanings.length > 1;
  return (
    <div
      lang={card.direction.langSource}
      dir={card.direction.sourceDir}
      className="space-y-2 text-lg text-muted"
    >
      {numbered ? (
        <ol className="space-y-3">
          {card.extras.map((e, i) =>
            e.hints.length === 0 && e.synonyms.length === 0 ? null : (
              <li key={i} className="flex gap-2">
                <span className="opacity-60">{i + 1}.</span>
                <div className="min-w-0 flex-1 space-y-2">
                  <MeaningExtras hints={e.hints} synonyms={e.synonyms} />
                </div>
              </li>
            ),
          )}
        </ol>
      ) : (
        <MeaningExtras
          hints={card.extras[0]?.hints ?? []}
          synonyms={card.extras[0]?.synonyms ?? []}
        />
      )}
    </div>
  );
}

/**
 * The bookmark (FR-L80–83), top right on both faces: an outline, filled red when the card is saved;
 * a lock for guests and a greyed bookmark while saving is paused (each says why for 2 s when
 * pressed, `message`). Keyboard: S.
 */
export type BookmarkProps = {
  state: BookmarkState;
  onPress: () => void;
  /** The 2-second message after a press that can't save (sign-in, paused, limit). */
  message?: string | null;
};

function Bookmark({ state, onPress, message, testId }: BookmarkProps & { testId?: string }) {
  const label =
    state === 'saved'
      ? strings.card.unsaveCard
      : state === 'guest'
        ? strings.card.saveSignIn
        : state === 'paused'
          ? strings.card.savePaused
          : strings.card.saveCard;
  return (
    <span className="relative flex shrink-0 items-center">
      <button
        type="button"
        data-testid={testId}
        data-state={state}
        aria-pressed={state === 'saved'}
        aria-label={label}
        title={`${label} (S)`}
        onClick={(e) => {
          e.stopPropagation();
          onPress();
        }}
        className={`bookmark flex h-9 w-9 items-center justify-center rounded-full ${
          state === 'saved'
            ? 'text-hint'
            : state === 'guest'
              ? 'text-muted'
              : state === 'paused'
                ? 'text-muted opacity-50'
                : 'text-muted hover:text-text'
        }`}
      >
        <span className="relative h-[22px] w-[22px]">
          <BookmarkIcon filled={state === 'saved'} />
          {state === 'guest' && (
            // Guests: the bookmark stays recognisable, with a small yellow lock on its top-right corner.
            <span
              data-testid="bookmark-lock"
              aria-hidden="true"
              className="absolute -top-[4px] -right-px h-[13px] w-[13px] text-hint drop-shadow-[0_0_1.5px_rgba(0,0,0,0.9)]"
            >
              <LockIcon />
            </span>
          )}
        </span>
      </button>
      {message && (
        <span
          role="status"
          className="bookmark-tip absolute top-1/2 right-full z-10 mr-1 -translate-y-1/2 rounded-[10px] bg-surface-2 px-3 py-1.5 text-sm whitespace-nowrap text-text shadow-lg"
        >
          {message}
        </span>
      )}
    </span>
  );
}

/**
 * The flip card (PRD FR-L22, §9.3–9.4). Front: the item, the multiple-meanings badge, and the
 * hints and synonyms under a live cover that a tap reveals (D-047). Back: the answer lines and,
 * for a translation, the literal meaning if any; then hints and synonyms (always, uncovered).
 * Only the round Flip button (or F / Space) turns the card: a tap elsewhere does nothing (D-047).
 */
export function FlipCard({
  card,
  side,
  hintsShown,
  onFlip,
  onToggleHints = () => undefined,
  decorative = false,
  answer = null,
  pulse = false,
  nudging = null,
  trace = false,
  answerAnimated = false,
  coverLearned = false,
  onCoverLearned = () => undefined,
  bookmark = null,
}: {
  card: CardView;
  side: CardSide;
  hintsShown: boolean;
  onFlip: () => void;
  /** Tapping the cover over the hints (D-047). */
  onToggleHints?: () => void;
  /** A purely visual copy (the Know animation): no test ids. */
  decorative?: boolean;
  /** The answer given to this card (right after "I don't know", or reached with Back, FR-L29a): a chip. */
  answer?: CardAnswer | null;
  /** Flip pulses gently until it's first used in the practice (D-066). */
  pulse?: boolean;
  /** Pump and shine, or shine alone, with the answer buttons (D-066, D-074); only the shine while it pulses. */
  nudging?: 'full' | 'shine' | null;
  /** Right after "I don't know": a red line races once around the card's edge (D-106). */
  trace?: boolean;
  /** The live card: its answer chip pops in, then tilts every 3s (D-108, D-161); copies keep it still. */
  answerAnimated?: boolean;
  /** The hints cover was opened and closed once in this practice: it stops hinting (D-121). */
  coverLearned?: boolean;
  onCoverLearned?: () => void;
  /** Saved cards (FR-L80): absent in previews and the decorative copies. */
  bookmark?: BookmarkProps | null;
}) {
  const tid = (id: string) => (decorative ? undefined : id);
  const frontTop = useRef<HTMLDivElement>(null);
  const backTop = useRef<HTMLDivElement>(null);
  useFitText(frontTop);
  useFitText(backTop);
  const label = `${card.direction.langSource.toUpperCase()} → ${card.direction.langTarget.toUpperCase()}`;
  const front = side === 'front';
  // On both faces; the test id goes on the front one only.
  const CHIP = chips();
  const answerChip = (face: 'front' | 'back') =>
    answer && (
      <p
        // Keyed by the card and the answer, so the pop plays again on each card and each change.
        key={`${card.termId}-${card.direction.langTarget}-${answer}`}
        className={`chip answer-chip shrink-0 whitespace-nowrap ${CHIP[answer].color} ${answerAnimated ? 'answer-chip--animated' : ''}`}
        data-testid={face === 'front' ? tid('answer-chip') : undefined}
      >
        {CHIP[answer].text}
        {/* No ✓ / ✗: the answer buttons have none either (D-089). */}
        {CHIP[answer].extra && <span className="sr-only">{CHIP[answer].extra}</span>}
      </p>
    );
  // The same row on both faces, so the direction, the chip and the bookmark stay put when the card
  // turns (D-049, D-091). The direction stays on the left in every language (D-080): reversed on
  // right-to-left pages, so the answer chip and the bookmark go right (the chip just before it).
  const topRow = (face: 'front' | 'back') => (
    <div className="flip-card__row flex items-center justify-between gap-2 rtl:flex-row-reverse">
      <p className="chip shrink-0">{label}</p>
      <div className="flex min-w-0 items-center gap-2 rtl:flex-row-reverse">
        {answerChip(face)}
        {bookmark && !decorative && (
          <Bookmark
            {...bookmark}
            message={face === (front ? 'front' : 'back') ? bookmark.message : null}
            {...(face === 'front' ? { testId: 'bookmark' } : {})}
          />
        )}
      </div>
    </div>
  );
  // The only way to turn the card (with F / Space): a stray tap must not flip it (D-047).
  const flipButton = (
    <PracticeButton
      kind="round"
      icon={<FlipIcon />}
      label={strings.practice.flip}
      // While it pulses (not used yet this practice) it still shines with the others, without the
      // pump, which would fight the pulse (D-074).
      className={`flip-card__flip ${
        pulse
          ? `is-breathing ${nudging ? 'is-shining nudge-4' : ''}`
          : nudging
            ? `${nudging === 'full' ? 'is-nudging' : 'is-shining'} nudge-4`
            : ''
      }`}
      hideLabel
      title={strings.practice.flipTitle}
      onClick={(e) => {
        e.stopPropagation();
        onFlip();
      }}
    />
  );

  // The hidden face is inert and aria-hidden, so only the visible face's Flip button is reachable.
  return (
    <div className={`flip-card ${front ? '' : 'is-flipped'}`}>
      {trace && (
        // Decorative, outside the turning faces: a "repeat" loop around the edge; the "Clicked" chip
        // says it in words.
        <svg className="dk-trace" aria-hidden="true">
          <rect x="0" y="0" width="100%" height="100%" rx="4" pathLength={100} />
        </svg>
      )}
      <div className="flip-card__inner" data-testid={tid('flip-card')} data-side={side}>
        <div className="flip-card__face flip-card__front" inert={!front} aria-hidden={!front}>
          {topRow('front')}
          {/* The item sits in the upper half of the card and never moves; hints and synonyms
              appear below the line, which is at the card's middle on both faces (PRD §9.3, D-095).
              A long item shrinks to fit (useFitText). */}
          <div
            ref={frontTop}
            className="flip-card__top flex flex-col items-center gap-4 py-4 text-center [justify-content:safe_center]"
          >
            <p
              lang={card.direction.langSource}
              dir={card.direction.sourceDir}
              data-testid={tid('front-text')}
              data-fit-main
              className="text-[calc(var(--fit,1)*clamp(2.5rem,8vw,5.5rem))] leading-tight font-bold tracking-tight break-words"
            >
              {card.front.text}
            </p>
            {card.multipleMeanings && (
              <span className="rounded-[var(--radius-practice)] bg-surface-2 px-3 py-1 text-sm text-accent">
                ◆ {strings.card.multipleMeanings}
              </span>
            )}
          </div>
          {/* Hints and synonyms under a live cover; nothing to cover when there are none (D-047). */}
          <div
            className="flex min-h-0 flex-1 flex-col border-t border-border pt-4"
            data-testid={hintsShown ? tid('front-hints') : undefined}
          >
            {!hasExtras(card) ? (
              <Extras card={card} />
            ) : (
              <HintsCover
                open={hintsShown}
                onToggle={onToggleHints}
                active={front && !decorative}
                learned={coverLearned}
                onLearned={onCoverLearned}
              >
                <Extras card={card} />
              </HintsCover>
            )}
          </div>
          {hintsShown && hasExtras(card) && (
            // A tap on the hints covers them again (D-078); this button stays for the keyboard and
            // screen readers, out of sight until it has keyboard focus.
            <button
              type="button"
              className="hints-hide sr-only focus-visible:not-sr-only"
              onClick={(e) => {
                e.stopPropagation();
                onToggleHints();
              }}
            >
              {strings.card.hideHints}
            </button>
          )}
          {flipButton}
        </div>

        <div className="flip-card__face flip-card__back" inert={front} aria-hidden={front}>
          {topRow('back')}
          {/* The answer starts on the side its language reads from (right for Hebrew) and shrinks
              to fit above the line (D-095). Each line has its label first, in the answer's
              language, then its entries (D-097). */}
          <div
            ref={backTop}
            dir={card.direction.targetDir}
            lang={card.direction.langTarget}
            className="flip-card__top flex flex-col py-2 text-start [justify-content:safe_center]"
          >
            <Back card={card} tid={tid} />
          </div>
          <div
            className="flex min-h-0 flex-1 flex-col border-t border-border pt-4"
            data-testid={tid('back-hints')}
          >
            {/* Long hints scroll on their own under the answer (D-050). */}
            <HintsArea>
              <Extras card={card} />
            </HintsArea>
          </div>
          {flipButton}
        </div>
      </div>
    </div>
  );
}
