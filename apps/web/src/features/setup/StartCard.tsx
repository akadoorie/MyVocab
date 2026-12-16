import type { HomeResponse } from '@myvocab/contracts';
import {
  allowedSizes,
  defaultFields,
  differsFromDefaults,
  fitSize,
  type StartChoices,
} from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { sitePageBackState } from '../../components/BackLink';
import { ButtonText } from '../../components/ButtonText';
import { Button3D } from '../../components/Button3D';
import { Deck } from '../../components/Deck';
import { Field, Stepper } from '../../components/Field';
import { LockIcon } from '../../components/Icons';
import { DEMO_FIRST_FLIP } from '../../routes/DemoCard';
import { api } from '../../lib/api';
import { useKeptState } from '../../lib/kept-state';
import { startGoogleSignIn, type SessionState } from '../../lib/session';
import { readFlag, writeFlag } from '../../lib/storage';
import { languageName, strings, topicName } from '../../strings';
import { playCue, playStep } from '../../lib/cues';
import { useDebounced } from './useDebounced';
import { useStartPractice } from './useStartPractice';

/** The dropdowns' own arrow (D-204): room for it at the end, closer to the edge in the narrow card. */
const SELECT = 'field-select pe-7 max-lg:pe-5 max-lg:[--chev-end:6px]';
/** The thickest the learner's deck gets, in card edges under it. */
const MAX_EDGES = 6;
const GUEST_TOAST_FLAG = 'myvocab.guestAmountToast';
/** How long the guest message stays over the Cards per practice field (D-045, D-070). */
const AMOUNT_TIP_MS = 2000;
/** How long the Topic counts are kept for a direction before asking again (D-064). */
const COUNTS_STALE_MS = 5 * 60_000;

export type { PracticeStartNotice } from './useStartPractice';

/**
 * The start card (PRD §6.1, §9.5). Every field has a default, so Start works immediately. A
 * learner's settings and Start are on a deck of cards that is thicker the more cards are chosen; a
 * guest's are plain, under the card they can flip (Landing).
 */
export function StartCard({
  meta,
  session,
  initialSelection,
  quiet = false,
}: {
  /** The home data (settings, languages, topics, the default direction's counts). */
  meta: HomeResponse;
  session: SessionState;
  initialSelection?: StartChoices | undefined;
  /** Hold back the automatic guest message (a failed sign-in notice is showing, FR-L56). */
  quiet?: boolean;
}) {
  const isGuest = session.isGuest;
  const isAdmin = session.user?.role === 'admin';
  /** The last key pressed on the Topic box, and where it stood then (its sounds, D-213). */
  const topicKey = useRef<{ key: string; at: number; index: number } | null>(null);
  const {
    start: startPractice,
    starting,
    error,
    offerSignIn,
    setError,
    containerRef,
  } = useStartPractice({
    meta,
    isGuest,
  });

  // A guest who flips the example card sees Start shine once: the real button (D-264).
  const [shine, setShine] = useState(false);
  useEffect(() => {
    if (!isGuest) return;
    const onFlip = () => setShine(true);
    window.addEventListener(DEMO_FIRST_FLIP, onFlip);
    return () => window.removeEventListener(DEMO_FIRST_FLIP, onFlip);
  }, [isGuest]);

  const defaults: StartChoices = useMemo(
    () => ({
      sourceLang: meta.defaults.langSource,
      targetLang: meta.defaults.langTarget,
      topicId: meta.defaults.topicId,
      size: isGuest ? meta.guest.practiceSize : meta.defaults.size,
    }),
    [meta, isGuest],
  );
  const [chosen, setChoices] = useKeptState<StartChoices>(
    `start.${isGuest ? 'guest' : 'user'}`,
    () =>
      initialSelection
        ? { ...initialSelection, size: isGuest ? meta.guest.practiceSize : initialSelection.size }
        : defaults,
  );

  // A direction turned off since it was chosen gives way to the default one (D-259).
  const offered = meta.directions.some(
    (d) => d.langSource === chosen.sourceLang && d.langTarget === chosen.targetLang,
  );
  const choices: StartChoices = offered
    ? chosen
    : { ...chosen, sourceLang: defaults.sourceLang, targetLang: defaults.targetLang };

  // The guest amount message (FR-L6): "Sign-in to change" covers the Cards per practice field
  // itself for a few seconds, on phones and desktop alike (D-044, D-070), so it shows where the
  // field is, however far the page is scrolled.
  const [amountTip, setAmountTip] = useState(false);
  const amountTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(amountTimer.current), []);
  const showGuestMessage = useCallback(() => {
    setAmountTip(true);
    window.clearTimeout(amountTimer.current);
    amountTimer.current = window.setTimeout(() => setAmountTip(false), AMOUNT_TIP_MS);
  }, []);

  // FR-L6: the guest message appears once per browser session automatically.
  const shownRef = useRef(false);
  useEffect(() => {
    if (quiet || !isGuest || shownRef.current || readFlag('session', GUEST_TOAST_FLAG)) return;
    shownRef.current = true;
    writeFlag('session', GUEST_TOAST_FLAG);
    showGuestMessage();
  }, [quiet, isGuest, showGuestMessage]);

  // Every count for the chosen direction (D-064): the count line and each Topic option read from
  // it, so changing the topic asks nothing. The home data carries the default direction's counts;
  // another direction asks once, kept for 5 minutes.
  const direction = useDebounced({ source: choices.sourceLang, target: choices.targetLang }, 300);
  const isHomeDirection =
    direction.source === meta.direction.langSource &&
    direction.target === meta.direction.langTarget;
  const available = useQuery({
    queryKey: ['counts', direction.source, direction.target, session.user?.id ?? null],
    queryFn: () => api.counts(direction.source, direction.target),
    staleTime: COUNTS_STALE_MS,
    enabled: !isHomeDirection,
  });
  // Counts for another direction (the debounce hasn't caught up yet) aren't shown.
  const counts =
    direction.source === choices.sourceLang && direction.target === choices.targetLang
      ? isHomeDirection
        ? meta.counts
        : available.data
      : undefined;
  const checking = counts === undefined && !available.isError;
  /** "Home [15]" once the counts are in (D-064). */
  const withCount = (name: string, n: number | undefined) =>
    n === undefined ? name : `${name} [${n}]`;
  const chosenTopic = choices.sample ? 'sample' : choices.saved ? 'saved' : (choices.topicId ?? '');
  /** The chosen option has no count of its own: it's the "N available" above, and the closed box on
      a phone has no room for both. */
  const unlessChosen = (option: string | number, n: number | undefined) =>
    option === chosenTopic ? undefined : n;
  const topicCount = (id: number) => (counts ? (counts.topics[String(id)] ?? 0) : undefined);

  const set = <K extends keyof StartChoices>(key: K, value: StartChoices[K]) => {
    setError(null);
    setChoices((c) => ({ ...c, [key]: value }));
  };

  // Guests play the sample set (D-038); admins may pick it too. Saved cards: the learner's own.
  const count = !counts
    ? undefined
    : isGuest || choices.sample
      ? counts.sample
      : choices.saved
        ? (counts.saved ?? 0)
        : choices.topicId === null
          ? counts.all
          : topicCount(choices.topicId);
  // Amounts above the available count are greyed out (D-057). While a new count loads, the
  // last one is kept, so + doesn't flash enabled.
  const [lastCount, setLastCount] = useState<number | undefined>(undefined);
  if (count !== undefined && count !== lastCount) setLastCount(count);
  const sizes = allowedSizes(meta.sizeOptions, count ?? lastCount);
  // A chosen amount that is no longer allowed shows (and starts) as the largest allowed one. The
  // choice itself is kept, so it comes back when more cards are available again.
  const effective: StartChoices = isGuest
    ? choices
    : { ...choices, size: fitSize(choices.size, sizes) };
  const defaultSet = defaultFields(effective, defaults);

  async function start() {
    if ((await startPractice(effective)) === 'empty') void available.refetch();
  }

  const nothingLeft = count === 0;
  // The cards the practice will deal (D-285): the amount, or every card left when there are fewer.
  // While a count loads, the amount.
  const dealt = count === undefined ? effective.size : Math.min(effective.size, count);
  const blockedByMaintenance = meta.maintenance.enabled && session.user?.role !== 'admin';
  const guestsDisabled = isGuest && !meta.guest.enabled;
  // The directions that are on (D-259): translations, then the same-language ones, which show a
  // gloss (D-258).
  const nameOf = (code: string) => languageName(meta.languages.find((l) => l.code === code)!);
  const directionOptions = meta.directions.map(({ langSource, langTarget }) => ({
    value: `${langSource}:${langTarget}`,
    label:
      langSource === langTarget
        ? strings.known.directionGloss(nameOf(langSource))
        : strings.setup.directionTranslation(nameOf(langSource), nameOf(langTarget)),
  }));

  const startButton = guestsDisabled ? (
    <Button3D size="lg" className="w-full" onClick={startGoogleSignIn}>
      {strings.setup.signInToStart}
    </Button3D>
  ) : offerSignIn ? (
    // Today's guest practices are used (D-191): Start would only be refused again.
    <Button3D size="lg" className="w-full" onClick={startGoogleSignIn}>
      {strings.nav.signIn}
    </Button3D>
  ) : nothingLeft && choices.saved && !isGuest ? (
    <div className="rounded-[10px] border border-border bg-surface-2 p-4 text-center">
      <p className="font-semibold">{strings.setup.emptySavedTitle}</p>
      <p className="mt-1 text-sm text-muted">
        <ButtonText text={strings.setup.emptySavedBody} />
      </p>
    </div>
  ) : nothingLeft ? (
    <div className="rounded-[10px] border border-border bg-surface-2 p-4 text-center">
      <p className="font-semibold">
        {isGuest ? strings.setup.emptyGuestTitle : strings.setup.emptyTitle}
      </p>
      <p className="mt-1 text-sm text-muted">
        {isGuest ? strings.setup.emptyGuestBody : strings.setup.emptyBody}
      </p>
      {!isGuest && (
        <Link
          to="/known"
          state={sitePageBackState('home', '/')}
          className="mt-3 inline-block text-sm text-accent hover:underline"
        >
          {strings.setup.emptyKnownLink}
        </Link>
      )}
    </div>
  ) : (
    <Button3D
      size="lg"
      className={`w-full ${shine ? 'is-shining' : ''}`}
      onAnimationEnd={() => setShine(false)}
      disabled={starting || blockedByMaintenance}
      onClick={() => void start()}
      data-sound="start"
    >
      {starting ? (isGuest ? strings.setup.botCheck : strings.setup.starting) : strings.setup.start}
    </Button3D>
  );

  // Start, with the bot check and any error under it.
  const startArea = (
    <div className="mt-4">
      {startButton}
      <div ref={containerRef} className="mt-3 flex justify-center empty:hidden" />

      {error && (
        // Large (the size of the old introduction, D-118), so it is easy to read.
        <p role="alert" className="mt-3 text-lg text-dontknow">
          {error}
        </p>
      )}
    </div>
  );

  const reset = differsFromDefaults(effective, defaults) && (
    <button
      type="button"
      className="text-sm text-accent underline-offset-2 hover:underline"
      onClick={() => {
        setError(null);
        setChoices(defaults);
      }}
    >
      {strings.setup.reset}
    </button>
  );

  // The direction on one line, Topic and the amount on the next (D-258). Topic gets more room than
  // the amount, as topic names can be long (D-257).
  const fields = (
    <div className="grid grid-cols-[minmax(0,calc(50%+18px))_minmax(0,1fr)] items-center gap-2">
      <div className="col-span-2">
        <Field
          label={strings.setup.direction}
          isDefault={defaultSet.has('sourceLang') && defaultSet.has('targetLang')}
        >
          {({ id, className }) => (
            <select
              id={id}
              className={`${className} ${SELECT}`}
              value={`${choices.sourceLang}:${choices.targetLang}`}
              onChange={(e) => {
                const [sourceLang, targetLang] = e.target.value.split(':') as [string, string];
                setError(null);
                setChoices((c) => ({ ...c, sourceLang, targetLang }));
              }}
            >
              {directionOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div>
        <Field
          label={strings.setup.topic}
          isDefault={isGuest || (defaultSet.has('topicId') && !choices.sample && !choices.saved)}
        >
          {({ id, className }) =>
            isGuest ? (
              // Guests play the sample set (D-038). The other topics are listed, greyed out
              // and unselectable, to show what signing in unlocks.
              <>
                <select
                  id={id}
                  className={`${className} locked-select topic-select pe-8`}
                  value="sample"
                  onChange={() => {}}
                >
                  <option value="sample" className="topic-special">
                    {strings.setup.sampleSet}
                  </option>
                  <option value="" disabled className="topic-special">
                    {withCount(strings.setup.general, counts?.all)}
                  </option>
                  {/* Saved cards need signing in (FR-L80): listed, locked. */}
                  <option value="saved" disabled className="topic-special">
                    {strings.setup.savedCards}
                  </option>
                  {/* A line between the special choices and the topics, all left-aligned (D-062).
                        No optgroup: desktop Chrome draws disabled options inside a group in its
                        own light grey and ignores ours (D-041). */}
                  {meta.topics.length > 0 && <hr />}
                  {meta.topics.map((c) => (
                    <option key={c.id} value={c.id} disabled>
                      {/* The full count: what signing in unlocks (D-064). */}
                      {withCount(topicName(c), topicCount(c.id))}
                    </option>
                  ))}
                </select>
                {/* In place of the arrow. */}
                <span className="lock-badge field__lock" aria-hidden="true">
                  <LockIcon />
                </span>
              </>
            ) : (
              <select
                id={id}
                className={`${className} ${SELECT} topic-select`}
                value={chosenTopic}
                onKeyDown={(e) => {
                  const at = Date.now();
                  topicKey.current = { key: e.key, at, index: e.currentTarget.selectedIndex };
                }}
                onChange={(e) => {
                  const v = e.target.value;
                  // Arrow keys on the closed box step through the list with a tick up or down;
                  // anything else is a topic picked (D-213). The phone's own picker reports only
                  // the final choice.
                  const k = topicKey.current;
                  const stepped =
                    k !== null &&
                    Date.now() - k.at < 150 && // the arrow's own change comes at once
                    (k.key === 'ArrowUp' || k.key === 'ArrowDown');
                  if (stepped) playCue(e.target.selectedIndex < k.index ? 'topicUp' : 'topicDown');
                  else playCue('topicPicked');
                  setError(null);
                  setChoices(({ sample: _sample, saved: _saved, ...c }) =>
                    v === 'sample'
                      ? { ...c, topicId: null, sample: true }
                      : v === 'saved'
                        ? { ...c, topicId: null, saved: true }
                        : { ...c, topicId: v === '' ? null : Number(v) },
                  );
                }}
              >
                {isAdmin && (
                  // Admins can play exactly what guests get (D-038).
                  <option value="sample" className="topic-special">
                    {withCount(strings.setup.sampleSet, unlessChosen('sample', counts?.sample))}
                  </option>
                )}
                <option value="" className="topic-special">
                  {withCount(strings.setup.general, unlessChosen('', counts?.all))}
                </option>
                {/* The learner's saved cards in this direction, known ones too (FR-L85). */}
                <option value="saved" className="topic-special">
                  {withCount(
                    strings.setup.savedCards,
                    unlessChosen('saved', counts?.saved ?? undefined),
                  )}
                </option>
                {/* A line between the special choices and the real topics, all left-aligned
                      (D-062; replaces the "Topics" heading of D-040). */}
                {meta.topics.length > 0 && <hr />}
                {meta.topics.map((c) => (
                  // A topic with nothing left to play is greyed out (D-064).
                  <option key={c.id} value={c.id} disabled={topicCount(c.id) === 0}>
                    {withCount(topicName(c), unlessChosen(c.id, topicCount(c.id)))}
                  </option>
                ))}
              </select>
            )
          }
        </Field>
      </div>
      <div>
        {isGuest ? (
          <div className="relative">
            <button
              type="button"
              aria-label={`${strings.setup.amount}: ${strings.setup.cards(meta.guest.practiceSize)}. ${strings.setup.guestAmountLocked}`}
              onClick={showGuestMessage}
              className="flex h-12 w-full items-center rounded-[10px] border border-border bg-surface-2 px-3 text-start text-base text-text max-lg:px-2 max-lg:text-sm"
            >
              {strings.setup.cards(meta.guest.practiceSize)}
            </button>
            <span className="lock-badge field__lock" aria-hidden="true">
              <LockIcon />
            </span>
            {/* The message covers the field itself (D-044, D-070). */}
            <div aria-live="polite">
              {amountTip && (
                <p className="amount-tip">
                  {/* One inline run, so the space after the link is kept. */}
                  <span>
                    <button
                      type="button"
                      onClick={startGoogleSignIn}
                      className="font-semibold text-accent underline underline-offset-2 hover:text-text"
                    >
                      {strings.nav.signInLink}
                    </button>{' '}
                    {strings.setup.guestAmountToast}
                  </span>
                </p>
              )}
            </div>
          </div>
        ) : (
          <Stepper
            label={strings.setup.amount}
            isDefault={defaultSet.has('size')}
            values={sizes}
            value={effective.size}
            onChange={(v) => {
              // A note per value, rising with the number (D-213).
              playStep(meta.sizeOptions.indexOf(v));
              set('size', v);
            }}
          />
        )}
      </div>
    </div>
  );

  if (isGuest)
    return (
      <section aria-labelledby="start-title">
        <h2 id="start-title" className="sr-only">
          {strings.setup.title}
        </h2>
        {fields}
        {startArea}
        <p className="mt-4 flex min-h-5 flex-wrap justify-center gap-x-4 text-sm text-muted">
          {!guestsDisabled && !offerSignIn && !nothingLeft && (
            <span>
              {strings.setup.guestNote(meta.guest.practiceSize)}
              {/* What signing in opens: every card in this direction (D-264). */}
              {counts && (
                <>
                  {' · '}
                  <span className="font-semibold text-hint">
                    {counts.all.toLocaleString('en-US')}
                  </span>{' '}
                  {strings.setup.withSignIn}
                </>
              )}
            </span>
          )}
          {reset}
        </p>
      </section>
    );

  return (
    <section aria-labelledby="start-title">
      <h2 id="start-title" className="sr-only">
        {strings.setup.title}
      </h2>
      <Deck
        edges={Math.min(meta.sizeOptions.filter((n) => n <= dealt).length + 1, MAX_EDGES)}
        room={MAX_EDGES}
      >
        <div className="deck__face p-4 pb-5 lg:p-7">
          <div className="mb-3 flex min-h-11 items-end justify-between gap-3">
            {/* What Start will deal, not the amount chosen below (D-285). */}
            <p
              className="flex items-baseline gap-2 text-[1.0625rem] font-medium"
              data-testid="dealt"
            >
              {nothingLeft ? (
                <span className="text-4xl leading-none font-bold">{strings.setup.noCards}</span>
              ) : (
                <>
                  <span className="text-4xl leading-none font-bold tabular-nums">{dealt}</span>
                  {strings.setup.cardsWord(dealt)}
                </>
              )}
            </p>
            {/* "Reset to defaults" above the count, so the count stays where it is. */}
            <div className="flex flex-col items-end">
              {reset}
              {/* The count stands out in yellow, like the version and the registered users (D-054). */}
              <p className="text-sm text-muted" aria-live="polite" data-testid="count-line">
                {checking ? (
                  strings.setup.checking
                ) : count === undefined || nothingLeft ? (
                  ''
                ) : count > dealt ? (
                  <>
                    {strings.setup.ofPrefix}{' '}
                    <span className="font-semibold text-hint">{count.toLocaleString('en-US')}</span>{' '}
                    {choices.saved && !isGuest
                      ? strings.setup.savedSuffix(count)
                      : strings.setup.newSuffix(count)}
                  </>
                ) : (
                  // The practice takes every card there is.
                  <span className="font-semibold text-hint">
                    {choices.saved && !isGuest ? strings.setup.allSaved : strings.setup.allLeft}
                  </span>
                )}
              </p>
            </div>
          </div>
          {fields}
          {startArea}
        </div>
      </Deck>
    </section>
  );
}
