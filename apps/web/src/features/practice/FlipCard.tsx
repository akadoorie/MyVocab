import {
  emphasizeHint,
  sharedTranslationRuns,
  type CardAnswer,
  type CardLabels,
  type CardSide,
} from '@myvocab/core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { CardShape, DirectionLabel } from '../../components/CardShape';
import { BookmarkIcon, FlipIcon, LockIcon, PencilIcon } from '../../components/Icons';
import { PracticeButton } from './ButtonBar';
import { strings } from '../../strings';
import { useCardLabels } from './card-labels';
import { useCardPart, type CardPart } from './card-parts';
import { HintsArea } from './HintsArea';
import { HintsCover } from './HintsCover';
import { ListenButton, listenText } from './Listen';
import type { BookmarkState, CardView } from './card-view';

/**
 * The "Clicked: …" chip on a card reached with Back (FR-L29a, D-049): short, its colour tells the
 * two Knows apart; the orange one's caption is there for screen readers only, and so is "Clicked:"
 * on phones, where it pushed the bookmark off the card (D-253).
 */
// A function, not a constant: it must read the strings of the language active now (D-080).
const chips = (): Record<CardAnswer, { color: string; text: string; extra?: string }> => ({
  know: { color: 'text-know', text: strings.card.answeredKnowShort },
  knowAgain: {
    color: 'text-again',
    text: strings.card.answeredKnowShort,
    extra: strings.card.answeredKnowAgainExtra,
  },
  dontKnow: { color: 'text-dontknow', text: strings.card.answeredDontKnowShort },
});

/** The smallest size the main text may shrink to (D-095). */
const MIN_FIT_PX = 12;

/** How far the term may shrink to stay on one line before it takes two (D-164). */
const ONE_LINE_MIN_FIT = 0.7;

/**
 * Shrinks the text of a card's upper part until it fits above the line, which sits at 54% of the
 * card's height (D-095, D-162): sets `--fit` (1 = full size) on the part, which every size in it
 * is multiplied by. The element marked `data-fit-main` must not go below MIN_FIT_PX. Runs again
 * when the card changes size, the fonts arrive, or its text changes (the admin preview changes a
 * card in place as it is typed, D-155).
 *
 * `oneLineFirst` (the term on the front, D-164): the main text first stays on one line, shrinking
 * down to ONE_LINE_MIN_FIT; past that it wraps (evenly, `text-wrap: balance`) at the largest size
 * that fits.
 *
 * A gloss card's glosses (marked `data-one-line`, D-230) go from the headline size down to a compact
 * one (`--gloss-grow`, 1 to 0) to stay on one line each; past that they wrap at the compact size.
 */
function useFitText(part: RefObject<HTMLDivElement | null>, oneLineFirst = false) {
  useLayoutEffect(() => {
    const el = part.current;
    if (!el) return;
    const fits = () =>
      el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    /** The largest size between `lo` and 1 that fits, to within about 1%. */
    const largestFit = (lo: number, test: () => boolean, size = '--fit') => {
      let hi = 1;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) / 2;
        el.style.setProperty(size, String(mid));
        if (test()) lo = mid;
        else hi = mid;
      }
      el.style.setProperty(size, String(lo));
    };
    const fit = () => {
      el.style.setProperty('--fit', '1');
      const main = el.querySelector<HTMLElement>('[data-fit-main]');
      main?.style.removeProperty('white-space');
      const glosses = [...el.querySelectorAll<HTMLElement>('[data-one-line]')];
      glosses.forEach((g) => g.style.removeProperty('white-space'));
      el.style.removeProperty('--gloss-grow');
      if (el.clientHeight === 0) return;
      if (glosses.length > 0) {
        glosses.forEach((g) => g.style.setProperty('white-space', 'nowrap'));
        const oneLine = () => fits() && glosses.every((g) => g.scrollWidth <= g.clientWidth + 1);
        if (oneLine()) return;
        el.style.setProperty('--gloss-grow', '0');
        if (oneLine()) return largestFit(0, oneLine, '--gloss-grow');
        glosses.forEach((g) => g.style.removeProperty('white-space'));
      }
      if (main && oneLineFirst) {
        main.style.setProperty('white-space', 'nowrap');
        const oneLine = () => fits() && main.scrollWidth <= main.clientWidth + 1;
        if (oneLine()) return;
        el.style.setProperty('--fit', String(ONE_LINE_MIN_FIT));
        if (oneLine()) return largestFit(ONE_LINE_MIN_FIT, oneLine);
        el.style.setProperty('--fit', '1');
        main.style.removeProperty('white-space');
      }
      if (fits()) return;
      const full = main ? parseFloat(getComputedStyle(main).fontSize) : 0;
      largestFit(full > 0 ? Math.min(1, MIN_FIT_PX / full) : 0.3, fits);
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
  }, [part, oneLineFirst]);
}

/** A meaning's number, in the same round badge as its box in the hints (D-227). */
function NumberBadge({ number }: { number: number }) {
  return (
    <span className="ms-[0.3em] inline-flex h-[1.5em] w-[1.5em] -translate-y-[0.1em] items-center justify-center rounded-full bg-accent/20 align-middle text-[0.85em] leading-none font-semibold text-accent">
      {number}
    </span>
  );
}

/**
 * One line of the card back (D-097): its label at the start (right for Hebrew), then its text. The
 * meaning's number, in a round badge, follows the label of each meaning's first line when there are
 * two or more (D-230). Both cells sit in the back text's two-column grid; this wrapper only carries the
 * size, colour and test id.
 */
function Line(props: {
  label: string;
  text: string;
  number?: number | null;
  card: CardView;
  className: string;
  muted?: boolean;
  testId?: string;
  /** The main text: shrinking to fit stops when its text reaches the smallest size (D-095). */
  main?: boolean;
  /** Stays on one line while it can, at a smaller size (a gloss card's gloss, D-230). */
  oneLineFirst?: boolean;
  /** Spacing above the line, on both cells (they are the grid's items). */
  spacing?: string;
  /** Every label of this language, on the card's first line: they set the column's width. */
  sizer?: CardLabels;
  /** The term editor's field behind this line (D-242). */
  part: CardPart;
}) {
  const { label, text, number, card, className, muted, testId, main, oneLineFirst, sizer } = props;
  const partProps = useCardPart();
  const { spacing = '' } = props;
  // The badge goes after the label's first line ("Trans." ①, then "+ literal" under it).
  const [first, ...rest] = label.split('\n');
  return (
    <div className={`contents ${className}`} data-testid={testId} data-fit-main={main || undefined}>
      <p className={`flip-card__label ${muted ? 'text-muted' : 'text-accent'} ${spacing}`}>
        {/* bdi: an English label on a right-to-left card keeps its full stop at its end. */}
        <bdi>{first}</bdi>
        {number !== null && number !== undefined && (
          <>
            {' '}
            <NumberBadge number={number} />
          </>
        )}
        {rest.length > 0 && (
          <>
            {'\n'}
            <bdi>{rest.join('\n')}</bdi>
          </>
        )}
        {sizer && <LabelSizer labels={sizer} />}
      </p>
      <p
        lang={card.direction.langTarget}
        dir={card.direction.targetDir}
        className={`leading-snug ${spacing}`}
        data-one-line={oneLineFirst || undefined}
        {...partProps(props.part)}
      >
        {text}
      </p>
    </div>
  );
}

/**
 * Gives the label column one width on every card of a language: that of its widest label, with room
 * for a badge where one can follow (D-230). No height, not seen and not read: the texts are CSS
 * content, taken from the attributes.
 */
function LabelSizer({ labels }: { labels: CardLabels }) {
  return (
    <span className="flip-card__label-sizer" aria-hidden="true">
      <span data-label={labels.translation} data-badge="" />
      <span data-label={labels.translationAlsoLiteral} />
      <span data-label={labels.gloss} data-badge="" />
      <span data-label={labels.literal} />
    </span>
  );
}

const MAIN_SIZE = 'text-[calc(var(--fit,1)*clamp(1.75rem,5.5vw,3.25rem))] font-bold';
const SECOND_SIZE =
  'text-[calc(var(--fit,1)*1.25rem)] font-semibold text-text md:text-[calc(var(--fit,1)*1.5rem)]';
/** The gloss under a translation (D-227): smaller, regular and muted, never under 13px. */
const PAIRED_GLOSS_SIZE =
  'text-[max(calc(var(--fit,1)*1rem),0.8125rem)] font-normal text-muted md:text-[max(calc(var(--fit,1)*1.125rem),0.8125rem)]';
/** A paired gloss sits close under its translation; the next meaning starts further down (D-227). */
const PAIRED_GLOSS_PULL = '-mt-[calc(var(--fit,1)*0.55rem)]';
const NEXT_MEANING_GAP = 'mt-[calc(var(--fit,1)*0.6rem)]';

/**
 * The card back (PRD §9.3): for each meaning in order, its translations and its gloss in the
 * target language (numbered when two or more); then "Literally" for a translation card. A gloss
 * card (same language) shows the glosses, each on one line while it can be (D-230). On a
 * translation card a gloss under a translation is its smaller, muted pair: close under it, starting
 * on the same line, and the next meaning further down (D-227, D-230).
 */
function Back({ card, tid }: { card: CardView; tid: (id: string) => string | undefined }) {
  // The back's labels are in the back's language (D-097, D-229), whatever the app's language.
  const labels = useCardLabels()(card.direction.langTarget);
  const { back } = card;
  const numbered = back.meanings.length > 1;
  // Neighbouring meanings with the same translations, each with its gloss (D-291): the translation
  // once, then their glosses, each with its meaning's number (its hints keep the same number).
  const runOf = new Map(sharedTranslationRuns(back).flatMap((run) => run.map((i) => [i, run])));
  // The first line on the card is the main one: shrinking to fit stops at its smallest size.
  const mainMeaning = back.meanings.findIndex(
    (m) => (back.kind === 'translation' && m.translations.length > 0) || m.gloss,
  );
  return (
    <div className="flip-card__back-text">
      {back.meanings.map((m, i) => {
        const number = numbered ? i + 1 : null;
        const hasTranslation = back.kind === 'translation' && m.translations.length > 0;
        const run = runOf.get(i);
        // In a run, after its first meaning: only the gloss, right under the one before.
        const joined = run !== undefined && run[0] !== i;
        const meaningGap = i > 0 ? NEXT_MEANING_GAP : '';
        const sizer = i === mainMeaning ? labels : undefined;
        return (
          <div key={i} className="contents" data-testid={tid(`back-meaning-${i + 1}`)}>
            {hasTranslation && !joined && (
              <Line
                part={`${i}.terms`}
                label={
                  back.literalSameAsTranslation ? labels.translationAlsoLiteral : labels.translation
                }
                text={m.translations.join(', ')}
                number={run ? null : number}
                card={card}
                main={i === mainMeaning}
                sizer={sizer}
                className={MAIN_SIZE}
                spacing={meaningGap}
              />
            )}
            {m.gloss && (
              <Line
                part={`${i}.gloss`}
                testId={tid(`gloss-${i + 1}`)}
                label={labels.gloss}
                text={m.gloss}
                number={hasTranslation && !run ? null : number}
                card={card}
                main={i === mainMeaning && !hasTranslation}
                sizer={hasTranslation ? undefined : sizer}
                oneLineFirst={back.kind === 'gloss'}
                muted={hasTranslation}
                spacing={joined ? '' : hasTranslation ? PAIRED_GLOSS_PULL : meaningGap}
                className={
                  hasTranslation
                    ? PAIRED_GLOSS_SIZE
                    : back.kind === 'translation'
                      ? SECOND_SIZE
                      : 'flip-card__gloss'
                }
              />
            )}
          </div>
        );
      })}
      {back.kind === 'translation' && back.literal.length > 0 && (
        <Line
          part="literal"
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

/**
 * Fits the term reminder on the card back to the card's width (D-162): a long term gets a smaller
 * font (`--term-fit`, 1 = full size), down to MIN_FIT_PX; past that it is cut with "…". The text's
 * width grows with its size, so one measure gives the size. Again when the card changes width,
 * the fonts arrive, or the text changes.
 */
function useFitWidth(chip: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = chip.current;
    if (!el) return;
    const fit = () => {
      el.style.setProperty('--term-fit', '1');
      if (el.clientWidth === 0 || el.scrollWidth <= el.clientWidth + 1) return;
      const style = getComputedStyle(el);
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const ratio = (el.clientWidth - padding) / (el.scrollWidth - padding);
      const full = parseFloat(style.fontSize) || 0;
      const smallest = full > 0 ? MIN_FIT_PX / full : 0;
      el.style.setProperty('--term-fit', String(Math.max(smallest, ratio * 0.98)));
    };
    fit();
    void el.ownerDocument.fonts?.ready.then(fit);
    const changed = typeof MutationObserver === 'undefined' ? null : new MutationObserver(fit);
    changed?.observe(el, { childList: true, subtree: true, characterData: true });
    // The row, not the chip: a shrunk chip doesn't grow by itself when the card gets wider.
    const row = el.parentElement;
    const resized = typeof ResizeObserver === 'undefined' || !row ? null : new ResizeObserver(fit);
    if (row) resized?.observe(row);
    return () => {
      changed?.disconnect();
      resized?.disconnect();
    };
  }, [chip]);
}

/** The flight is skipped for "reduce motion" (and where it can't be detected, e.g. tests). */
const motionAllowed = () =>
  window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;

/** Where an element sits inside `container`, from the layout: the card's turn doesn't change it. */
function offsetIn(el: HTMLElement, container: HTMLElement) {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== container) {
    x += node.offsetLeft;
    y += node.offsetTop;
    const parent = node.offsetParent as HTMLElement | null;
    if (parent && parent !== container) {
      x -= parent.scrollLeft;
      y -= parent.scrollTop;
    }
    node = parent;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** The same length and curve as the card's turn (.flip-card__inner in base.css). */
const FLIGHT_MS = 450;
const FLIGHT_EASING = 'cubic-bezier(0.2, 0.7, 0.2, 1)';
/** The part of the flight, at the chip's end, where the copy and the chip's text cross-fade. */
const FADE_SHARE = 0.35;

/**
 * As the card turns (D-162), the big term flies into the small chip on the back, shrinking on the
 * way; turning back, it grows into its place on the front. A copy does the flying, in a layer over
 * the card that doesn't turn; the real term stays hidden until it lands, and near the chip the
 * copy fades into the chip's own text. Only
 * when the same card turns, and never with "reduce motion".
 */
function useTermFlight(props: {
  enabled: boolean;
  side: CardSide;
  cardKey: string;
  card: RefObject<HTMLDivElement | null>;
  frontText: RefObject<HTMLParagraphElement | null>;
  chip: RefObject<HTMLSpanElement | null>;
}) {
  const { enabled, side, cardKey, card, frontText, chip } = props;
  const last = useRef({ side, cardKey });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { side, cardKey };
    if (!enabled || before.side === side || before.cardKey !== cardKey || !motionAllowed()) return;
    const box = card.current;
    const text = frontText.current;
    const target = chip.current;
    if (!box || !text || !target || typeof box.animate !== 'function') return;
    const from = offsetIn(text, box);
    const to = offsetIn(target, box);
    if (from.w === 0 || to.w === 0) return;
    const fromSize = parseFloat(getComputedStyle(text).fontSize);
    const toSize = parseFloat(getComputedStyle(target).fontSize);
    if (!(fromSize > 0 && toSize > 0)) return;
    const ghost = text.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('data-testid');
    ghost.removeAttribute('data-fit-main');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.className = 'flip-card__term-ghost';
    Object.assign(ghost.style, {
      left: `${from.x}px`,
      top: `${from.y}px`,
      width: `${from.w}px`,
      height: `${from.h}px`,
      fontSize: `${fromSize}px`,
    });
    const dx = to.x + to.w / 2 - (from.x + from.w / 2);
    const dy = to.y + to.h / 2 - (from.y + from.h / 2);
    const small = `translate(${dx}px, ${dy}px) scale(${toSize / fromSize})`;
    // The big term may wrap onto two lines and the chip never does: near the chip, the copy and the
    // chip's own text cross-fade, so the change of lines doesn't show. Near the front it lands
    // exactly on the real term, so that end swaps at once.
    const toBack = side === 'back';
    const keyframes = toBack
      ? [
          { transform: 'none', opacity: 1 },
          { opacity: 1, offset: 1 - FADE_SHARE },
          { transform: small, opacity: 0 },
        ]
      : [
          { transform: small, opacity: 0 },
          { opacity: 1, offset: FADE_SHARE },
          { transform: 'none', opacity: 1 },
        ];
    const timing = { duration: FLIGHT_MS, easing: FLIGHT_EASING };
    text.style.setProperty('visibility', 'hidden');
    box.appendChild(ghost);
    const flight = ghost.animate(keyframes, { ...timing, fill: 'forwards' });
    const chipText = toBack
      ? target.animate(
          [
            { color: 'transparent' },
            { color: 'transparent', offset: 1 - FADE_SHARE },
            { color: getComputedStyle(target).color },
          ],
          timing,
        )
      : null;
    const land = () => {
      ghost.remove();
      text.style.removeProperty('visibility');
    };
    flight.onfinish = land;
    // A new turn before this one lands: this flight ends where it is and the new one starts.
    return () => {
      flight.cancel();
      chipText?.cancel();
      land();
    };
  }, [enabled, side, cardKey, card, frontText, chip]);
}

/** The line that races around the card's edge after "I don't know" (D-106), along the cut corner too. */
function EdgeTrace({ side }: { side: CardSide }) {
  const svg = useRef<SVGSVGElement>(null);
  const line = useRef<SVGPathElement>(null);
  useLayoutEffect(() => {
    const box = svg.current;
    if (!box) return;
    const { clientWidth: w, clientHeight: h } = box;
    const cut = parseFloat(getComputedStyle(box).getPropertyValue('--card-cut')) || 0;
    line.current?.setAttribute(
      'd',
      side === 'front' ? `M0 0H${w - cut}L${w} ${cut}V${h}H0Z` : `M${cut} 0H${w}V${h}H0V${cut}Z`,
    );
  }, [side]);
  return (
    <svg ref={svg} className="dk-trace" aria-hidden="true">
      <path ref={line} pathLength={100} />
    </svg>
  );
}

const hasExtras = (card: CardView) =>
  card.extras.some((e) => e.hints.length > 0 || e.synonyms.length > 0);

/** "–" for nothing to show, read as "none" in the hints' language (D-227, D-229). */
const Dash = ({ none }: { none: string }) => (
  <>
    <span aria-hidden="true">–</span>
    <span className="sr-only">{none}</span>
  </>
);

/**
 * One meaning's synonyms, then its hint sentences (D-050). On its own (one meaning) a gap separates
 * them (D-051); in a meaning's box (`boxed`, D-227) the box spaces them, and when any meaning of
 * the card has synonyms (`allSynonymsLines`) every box has the Synonyms line, with "–" when the
 * meaning has none, so the boxes read the same way.
 */
function MeaningExtras({
  index,
  term,
  labels,
  hints,
  synonyms,
  boxed = false,
  allSynonymsLines = false,
}: {
  /** The meaning's place on the card. */
  index: number;
  term: string;
  /** The term's language's card labels (D-229). */
  labels: CardLabels;
  hints: string[];
  synonyms: string[];
  boxed?: boolean;
  allSynonymsLines?: boolean;
}) {
  const synonymsLine = synonyms.length > 0 || allSynonymsLines;
  const partProps = useCardPart();
  return (
    <>
      {synonymsLine && (
        // In the term's language and direction, like the hints, whatever the app's language
        // (D-229): "Synonyms" on the left for English, מילים נרדפות on the right for Hebrew. A
        // size below the hints (D-227).
        <p
          className="text-[0.9375rem]"
          data-testid="card-synonyms"
          {...partProps(`${index}.synonyms`)}
        >
          {/* The label a little brighter than the muted text around it. */}
          <span className="font-medium text-[#cdc6e6]">{labels.synonyms}</span>:{' '}
          {synonyms.length > 0 ? synonyms.join(', ') : <Dash none={labels.noSynonyms} />}
        </p>
      )}
      {hints.length > 0 && (
        // After synonyms, a gap: one empty line on desktop, a tighter 1rem on phones (D-051).
        <ul
          className={`space-y-1 ${synonymsLine && !boxed ? 'pt-2 md:pt-5' : ''}`}
          aria-label={strings.card.hints}
          {...partProps(`${index}.hints`)}
        >
          {hints.map((h) => (
            <li key={h} className="flex gap-2">
              <span aria-hidden="true">•</span>
              <span>
                {/* The term is bold where it appears (D-175); a hint's own `**word**` marks
                    decide instead when it has any (D-143). The rest stays plain text. */}
                {emphasizeHint(h, term).map((part, i) =>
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

/**
 * The hints area: each meaning's synonyms and hints. With two or more meanings each one, even an
 * empty one, gets a softly tinted box with its number in a round badge, like the card back (D-227),
 * so it is clear which hints belong to which meaning. The Synonyms lines appear only when some
 * meaning has synonyms; without any, an empty box shows just "–".
 */
function Extras({ card }: { card: CardView }) {
  // The hints area's labels are in the term's language (D-229).
  const labels = useCardLabels()(card.direction.langSource);
  if (!hasExtras(card)) {
    return (
      <p lang={card.direction.langSource} dir={card.direction.sourceDir} className="text-muted">
        {labels.noHints}
      </p>
    );
  }
  const numbered = card.back.meanings.length > 1;
  const anySynonyms = card.extras.some((e) => e.synonyms.length > 0);
  return (
    <div
      lang={card.direction.langSource}
      dir={card.direction.sourceDir}
      className="space-y-2 text-lg text-muted"
    >
      {numbered ? (
        <ol className="space-y-3">
          {card.extras.map((e, i) => (
            <li
              key={i}
              className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3"
              data-testid="meaning-extras"
            >
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/20 text-sm font-semibold text-accent">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <MeaningExtras
                  index={i}
                  term={card.front.text}
                  labels={labels}
                  hints={e.hints}
                  synonyms={e.synonyms}
                  boxed
                  allSynonymsLines={anySynonyms}
                />
                {!anySynonyms && e.hints.length === 0 && (
                  <p>
                    <Dash none={labels.noSynonyms} />
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <MeaningExtras
          index={0}
          term={card.front.text}
          labels={labels}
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

/** Admins only (D-281): ✎ opens "Fix this card" over the practice. */
function FixKey({ onPress, testId }: { onPress: () => void; testId?: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-fix-card
      aria-label={strings.card.fixCard}
      aria-haspopup="dialog"
      title={strings.card.fixCard}
      onClick={(e) => {
        e.stopPropagation();
        onPress();
      }}
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:text-text"
    >
      <span className="h-[22px] w-[22px]">
        <PencilIcon />
      </span>
    </button>
  );
}

/**
 * The flip card (PRD FR-L22, §9.3–9.4). Front: the item, the multiple-meanings badge, and the
 * hints and synonyms under a live cover that a tap reveals (D-047). Back: its text lines and,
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
  termAnimated = false,
  coverLearned = false,
  onCoverLearned = () => undefined,
  bookmark = null,
  onFix = null,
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
  /** The live card: the term flies between the front and the chip on the back as it turns (D-162). */
  termAnimated?: boolean;
  /** The hints cover was opened and closed once in this practice: it stops hinting (D-121). */
  coverLearned?: boolean;
  onCoverLearned?: () => void;
  /** Saved cards (FR-L80): absent in previews and the decorative copies. */
  bookmark?: BookmarkProps | null;
  /** Admins in a practice (D-281): ✎ before the bookmark, on both faces. */
  onFix?: (() => void) | null;
}) {
  const tid = (id: string) => (decorative ? undefined : id);
  const partProps = useCardPart();
  const frontTop = useRef<HTMLDivElement>(null);
  const backTop = useRef<HTMLDivElement>(null);
  useFitText(frontTop, true);
  useFitText(backTop);
  const cardBox = useRef<HTMLDivElement>(null);
  const frontText = useRef<HTMLParagraphElement>(null);
  const termChip = useRef<HTMLSpanElement>(null);
  useFitWidth(termChip);
  useTermFlight({
    enabled: termAnimated && !decorative,
    side,
    cardKey: `${card.termId}-${card.direction.langTarget}`,
    card: cardBox,
    frontText,
    chip: termChip,
  });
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
        <span className="max-md:sr-only">{strings.card.answeredPrefix}</span>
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
      <p className="chip shrink-0">
        <DirectionLabel
          from={card.direction.langSource}
          to={card.direction.langTarget}
          side={face}
        />
      </p>
      <div className="flex min-w-0 items-center gap-2 rtl:flex-row-reverse">
        {answerChip(face)}
        {/* Listen (D-184): English only, just before the bookmark; not on the decorative copies. */}
        {!decorative && listenText(card, face) && <ListenButton text={listenText(card, face)!} />}
        {/* After Listen, which is on English faces only, so ✎ stays put as the card turns. */}
        {onFix && !decorative && (
          <FixKey onPress={onFix} {...(face === 'front' ? { testId: 'fix-card' } : {})} />
        )}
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
    <div ref={cardBox} className={`flip-card ${front ? '' : 'is-flipped'}`}>
      {trace && (
        // Decorative, outside the turning faces: a "repeat" loop around the edge; the "Clicked" chip
        // says it in words.
        <EdgeTrace side={side} />
      )}
      <div className="flip-card__inner" data-testid={tid('flip-card')} data-side={side}>
        <div className="flip-card__face flip-card__front" inert={!front} aria-hidden={!front}>
          <CardShape side="front" />
          <div className="flip-card__body">
            {topRow('front')}
            {/* The item sits above the line and never moves; hints and synonyms appear below the
              line, at 54% of the card's height on both faces (PRD §9.3, D-095, D-162). A long item
              shrinks to stay on one line, down to 70%; past that it takes two even lines, both
              centred, at the largest size that fits (useFitText, D-164). */}
            <div
              ref={frontTop}
              className="flip-card__top flex flex-col items-center gap-4 py-4 text-center [justify-content:safe_center]"
            >
              <p
                ref={frontText}
                lang={card.direction.langSource}
                dir={card.direction.sourceDir}
                data-testid={tid('front-text')}
                data-fit-main
                className="max-w-full text-[calc(var(--fit,1)*clamp(2.5rem,8vw,5.5rem))] leading-tight font-bold tracking-tight text-balance break-words"
                {...partProps('text')}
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
              className="flip-card__hints flex min-h-0 flex-1 flex-col border-t border-border pt-4"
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
        </div>

        <div className="flip-card__face flip-card__back" inert={front} aria-hidden={front}>
          <CardShape side="back" />
          <div className="flip-card__body">
            {topRow('back')}
            {/* The term, small, to remind what the back is for (D-162): on its own row under the
              top one, on the left in every language like the direction chip. A long term gets a
              smaller font to fit the width; the row's height is taken from the back text's part, so
              the line stays where it is on the front. */}
            <div className="flip-card__term-row">
              <span
                ref={termChip}
                lang={card.direction.langSource}
                dir={card.direction.sourceDir}
                title={card.front.text}
                data-testid={tid('term-chip')}
                className="flip-card__term"
                {...partProps('text')}
              >
                {card.front.text}
              </span>
            </div>
            {/* The back text starts on the side its language reads from (right for Hebrew) and shrinks
              to fit above the line (D-095). Each line has its label first, in the back's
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
              className="flip-card__hints flex min-h-0 flex-1 flex-col border-t border-border pt-4"
              data-testid={tid('back-hints')}
            >
              {/* Long hints scroll on their own under the back text (D-050). */}
              <HintsArea>
                <Extras card={card} />
              </HintsArea>
            </div>
            {flipButton}
          </div>
        </div>
      </div>
    </div>
  );
}
