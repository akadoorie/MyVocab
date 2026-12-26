import {
  answerOf,
  canDispatch,
  currentCardId,
  dontKnowMovesOn,
  practiceProgress,
  practiceReducer,
  practiceSummary,
  type KnownMark,
  type PracticeActionType,
} from '@myvocab/core';
import { useQuery } from '@tanstack/react-query';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Navigate, useBlocker, useLocation, useNavigate } from 'react-router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast, useToastLift } from '../../components/Toast';
import { homeQuery, startGoogleSignIn, useSession } from '../../lib/session';
import { strings } from '../../strings';
import {
  insufficientText,
  useStartPractice,
  type PracticeStartNotice,
} from '../setup/useStartPractice';
import { AppVersion } from '../../components/AppVersion';
import { backState } from '../../components/BackLink';
import { HomeIcon, LogoMark } from '../../components/Icons';
import { ButtonBar } from './ButtonBar';
import type { BookmarkState, CardView } from './card-view';
import { FlipCard } from './FlipCard';
import { GlassKnock } from './GlassKnock';
import { useUnlockSound } from '../../lib/audio';
import { playCue, useButtonSounds, type Cue } from '../../lib/cues';
import { useIdle } from './useIdle';
import { useProgress } from './ProgressProvider';
import { clearPractice, loadPractice, savePractice, type StoredPractice } from './practice-storage';
import { RoundBreak, DEFAULT_CONTINUE_SECONDS, ShortcutsMenu, Summary } from './PracticeScreens';
import { summaryTerms, type SummaryTermLists } from './SummaryTerms';
import { FireworkGhost } from './FireworkGhost';
import { RollGhost, type KnowRoll } from './RollGhost';
import { useCountdown } from './useCountdown';
import { usePracticeShortcuts } from './usePracticeShortcuts';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { SoundSwitch } from '../../components/SoundSwitch';
import { RoundBar } from './RoundBar';
import { SlideGhost, type CardSlide } from './SlideGhost';
import { useSwipe } from './useSwipe';
import { SwipeHint } from './SwipeHint';
import {
  markSwipeLearned,
  pickSwipeHint,
  readSwipeHintSeen,
  recordSwipeHintShown,
  TOUCH_QUERY,
  type SwipeDir,
  type SwipeHintDirs,
} from './swipe-hint';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { FlipHint } from './FlipHint';
import {
  FLIP_HINT_FIRST_MS,
  FLIP_HINT_REPEAT_MS,
  isFlipLearned,
  markFlipLearned,
} from './flip-hint';

// "Fix this card" (D-281): admins only, its own chunk, so learners never download it.
const loadFixSheet = () => import('../admin/CardFixSheet');
const CardFixSheet = lazy(async () => ({ default: (await loadFixSheet()).CardFixSheet }));

/**
 * The card an admin opened the full editor for from "Fix this card" (D-284): the practice stays
 * saved meanwhile, and on the way back it shows that card as it is now, with the time away not
 * counted as idle. Kept here, not in the practice's storage: it only matters within this visit.
 */
let awayInEditor: { termId: string; langTarget: string; practiceToken: string | null } | null =
  null;

/** The swipe hint waits this long after a change, so the card has finished arriving (D-135). */
const SWIPE_HINT_SETTLE_MS = 900;

/** How long "Sign-in required" covers the locked green button (D-043). */
const LOCKED_TIP_MS = 1500;
/** How long the bookmark's message stays (FR-L80). */
const BOOKMARK_TIP_MS = 2000;
/** The nudge (D-066): full on the first cards of each round, then only when the user waits. */
const NUDGE_CARDS = 3;
const NUDGE_DELAY_MS = 300;
const NUDGE_IDLE_MS = 4000;
/** While the user still waits, a soft shine (no pump) repeats this often (D-074). */
const SHINE_EVERY_MS = 10_000;
/** The gap that lets a nudge start over when a button that is off is pressed again. */
const RESTART_MS = 30;
/** Long enough for the staggered pump and shine to finish (base.css). */
const NUDGE_MS = 1700;

/** The five buttons under the card (Back, the three answers, Next). */
const BAR_ACTIONS: readonly string[] = ['BACK', 'DONT_KNOW', 'KNOW_AGAIN', 'KNOW', 'NEXT'];
const isBarAction = (action: string): action is PracticeActionType => BAR_ACTIONS.includes(action);

/** A full nudge (pump, then shine) or the shine alone (the repeats, D-074). */
export type NudgeKind = 'full' | 'shine';
/** Next's countdown after "I don't know", when the practice doesn't say (D-069). */
const DEFAULT_NEXT_SECONDS = 10;

/**
 * How the buttons should nudge now (D-066, D-074). `step` changes whenever the screen changes state
 * (a new card, a flip, hints, Don't know). On the first cards of a round every change nudges,
 * shortly after; after that, only a pause of a few seconds does. While the user still waits, a
 * soft shine repeats every 10 seconds. Off for "reduce motion".
 */
function useNudge(step: string, full: boolean, enabled: boolean): NudgeKind | null {
  // What is playing, and for which step: a new step drops the class, so the next one restarts.
  const [playing, setPlaying] = useState<{ step: string; kind: NudgeKind } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const timers: number[] = [];
    const play = (kind: NudgeKind) => {
      setPlaying({ step, kind });
      timers.push(window.setTimeout(() => setPlaying(null), NUDGE_MS));
    };
    if (full) timers.push(window.setTimeout(() => play('full'), NUDGE_DELAY_MS));
    timers.push(window.setTimeout(() => play('full'), NUDGE_IDLE_MS));
    const shine = window.setInterval(() => play('shine'), SHINE_EVERY_MS);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.clearInterval(shine);
    };
  }, [step, full, enabled]);
  return playing?.step === step ? playing.kind : null;
}

export type KnownSink = {
  /** A Know was made (signed-in learners keep it for the practice's request, D-137). */
  onKnow(mark: KnownMark, langTarget: string): void;
  /** A Know was changed to Don't know on a card reached with Back (FR-L29a); in that direction. */
  onUnknow(termId: string, langTarget: string): void;
};

const noopSink: KnownSink = { onKnow: () => undefined, onUnknow: () => undefined };

/**
 * The practice screen. Signed-in learners' Know marks and saves stay in the progress store and go in
 * one request at the end (D-137); guests' marks go nowhere (FR-L55). `knownSink` overrides the store
 * (tests).
 *
 * Keyed by the history entry: "New practice" on the summary saves the next practice and navigates to
 * /practice again, which mounts a fresh screen that loads it (FR-L32).
 */
export function PracticePage({ knownSink }: { knownSink?: KnownSink }) {
  const location = useLocation();
  return <PracticeScreen key={location.key} {...(knownSink ? { knownSink } : {})} />;
}

/** The round break's and the summary's page frame: as the card screen's (D-126). */
const LOOP_FRAME =
  'mx-auto flex min-h-dvh w-full max-w-[1100px] flex-col px-4 pt-4 md:px-8 md:pt-8';
/** Their content column, as before (640px, centred, room below). */
// Room above (pt-6), so the card never covers the version under Home (D-128).
const LOOP_COLUMN = 'mx-auto flex w-full max-w-[640px] flex-1 flex-col pt-6 pb-6';

function PracticeScreen({ knownSink }: { knownSink?: KnownSink }) {
  const [stored] = useState<StoredPractice | null>(() => loadPractice());
  // Loaded early (usually cached from the start card), so "New practice" is ready at the end.
  useQuery(homeQuery);
  // The practice's own state is the record of its marks; the store copies it (below). Tests can
  // watch each Know through `knownSink`.
  const sink = knownSink ?? noopSink;

  // No page bounce while practising, so a slightly diagonal swipe on a phone moves only the card,
  // not the whole screen (D-134).
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('no-overscroll');
    return () => root.classList.remove('no-overscroll');
  }, []);

  if (!stored) return <Navigate to="/" replace />;
  return <Practice stored={stored} knownSink={sink} />;
}

function Practice({ stored, knownSink }: { stored: StoredPractice; knownSink: KnownSink }) {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  // Desktop toasts float above the answer buttons, as on a phone (D-303).
  useToastLift('11rem');
  const store = useProgress();
  const [state, dispatch] = useReducer(practiceReducer<string>, stored.state);
  // The cards as they came, but a card an admin fixed here shows as fixed (D-281).
  const [cardList, setCardList] = useState(stored.cards);
  const cards = useMemo(() => new Map(cardList.map((c) => [c.termId, c])), [cardList]);
  // Admins: ✎ on the card opens "Fix this card" over the practice, which waits meanwhile (D-281).
  const isAdmin = useSession().user?.role === 'admin';
  const [fixing, setFixing] = useState<CardView | null>(null);
  useEffect(() => {
    if (isAdmin) void loadFixSheet();
  }, [isAdmin]);
  // Back from the full editor (D-284): the card as it is now.
  const [backFromEditor] = useState(() =>
    awayInEditor?.practiceToken === stored.practiceToken
      ? { ...awayInEditor, backAt: Date.now() }
      : null,
  );
  useEffect(() => {
    awayInEditor = null;
    if (!backFromEditor) return;
    let current = true;
    void loadFixSheet()
      .then((m) => m.freshCard(backFromEditor.termId, backFromEditor.langTarget))
      .then(
        (fresh) => {
          if (!current || !fresh) return;
          setCardList((list) =>
            list.map((c) => (c.termId === fresh.termId ? { ...c, ...fresh } : c)),
          );
        },
        // Out of reach: the card stays as it was in this practice.
        () => undefined,
      );
    return () => {
      current = false;
    };
  }, [backFromEditor]);
  // Bookmarks changed in this practice (a card's `saved` is how it came, FR-L80).
  const [saves, setSaves] = useState<Record<string, boolean>>(stored.saves);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [announcement, setAnnouncement] = useState('');
  // Home (or Esc) asks before ending the practice (PRD FR-L30a; there is no Stop button, D-072).
  const [askedHome, setConfirmLeave] = useState(false);
  // So does a "Back": the iPhone's swipe from the left edge, Android's Back, the browser's (D-172).
  // Only Back is caught: the app's own moves (Home → Yes, the idle exit, the summary's buttons)
  // go through, and so does any move once the practice has ended.
  const backBlocker = useBlocker(
    ({ historyAction }) =>
      historyAction === 'POP' && state.phase !== 'finished' && state.phase !== 'stopped',
  );
  // While "Fix this card" is open, a Back closes it instead (it asks first if something isn't saved).
  const backWhileFixing = fixing !== null && backBlocker.state === 'blocked';
  const confirmLeave = askedHome || (backBlocker.state === 'blocked' && fixing === null);
  // A question or "Fix this card" is open: no keys, swipes, countdown, knock or nudges.
  const paused = confirmLeave || fixing !== null;
  const cardRef = useRef<HTMLDivElement>(null);
  const knockBox = useRef<HTMLDivElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);
  const [roll, setRoll] = useState<KnowRoll | null>(null);
  const clearRoll = useCallback(() => setRoll(null), []);
  // Next and Back: the old card slides out sideways while the new one slides in (D-110).
  const [slide, setSlide] = useState<CardSlide | null>(null);
  const clearSlide = useCallback(() => setSlide(null), []);
  // Where the next card comes in from: the right for Next and the Knows (a little later, under the
  // Know animation), the left for Back; a new round's first card rises in (D-110).
  // Opened and closed the hints cover once: it stops showing it can be tapped, for the rest of
  // the practice (D-121).
  const [coverLearned, setCoverLearned] = useState(false);
  const learnCover = useCallback(() => setCoverLearned(true), []);
  const [enterFrom, setEnterFrom] = useState<'right' | 'know' | 'left' | 'rise'>('rise');

  // The summary celebrates once per practice (FR-L32a), also across Back and a refresh.
  const [celebrated, setCelebrated] = useState(stored.celebrated ?? false);
  const markCelebrated = useCallback(() => setCelebrated(true), []);
  // Each break's round path plays once (D-177), also across Back and a refresh.
  const [roundShown, setRoundShown] = useState(stored.roundShown ?? 0);
  // Flip pulses until it's first used in the practice, also across a refresh (D-066).
  const [flipped, setFlipped] = useState(stored.flipped ?? false);
  // The card Flip was last used on: it stops nudging there (D-074).
  const [flippedCard, setFlippedCard] = useState<string | null>(null);
  // The card the red loop runs around, right after "I don't know" (D-106).
  const [tracedCard, setTracedCard] = useState<string | null>(null);

  // Persist on every change; Stop clears it (FR-L33). A finished practice stays saved until the
  // summary is left (Home or New practice), so switching the language on the summary, which
  // re-mounts the screen, shows the summary again rather than going Home (D-123).
  // The idle flow (D-137): after 6 minutes without a tap, click, key or swipe, the practice ends and
  // the screen goes Home; what was marked is sent and kept.
  const leave = useCallback(() => {
    void store?.send();
    clearPractice();
    navigate('/', { replace: true });
  }, [store, navigate]);
  // The sounds must be unlocked by a tap (iPhones): any tap in the practice does it. Every button
  // sounds (D-207); the practice's own actions play their cue in `act`.
  useUnlockSound();
  useButtonSounds();
  const idle = useIdle({
    enabled: state.phase !== 'finished' && state.phase !== 'stopped',
    // The time in the full editor isn't idle time (D-284).
    initialLastActivity: backFromEditor?.backAt ?? stored.lastActivity,
    onExit: leave,
    knockMinutes: stored.knockMinutes,
    exitMinutes: stored.idleExitMinutes,
  });

  useEffect(() => {
    if (state.phase === 'stopped') clearPractice();
    else
      savePractice({
        ...stored,
        cards: cardList,
        state,
        celebrated,
        roundShown,
        flipped,
        saves,
        lastActivity: idle.lastActivity,
      });
    if (state.phase === 'stopped') navigate('/', { replace: true });
  }, [
    state,
    stored,
    cardList,
    navigate,
    celebrated,
    roundShown,
    flipped,
    saves,
    idle.lastActivity,
  ]);

  // The store keeps a copy of this practice's Know marks and saves (D-137): nothing is sent during
  // the practice; the copy survives a closed tab and goes with the next request.
  useEffect(() => {
    const token = stored.practiceToken;
    if (!store || !token || stored.isGuest) return;
    const target = (id: string) => cards.get(id)?.direction.langTarget ?? '';
    store.set(
      token,
      state.known
        .filter((k) => !k.again)
        .map((k) => ({ termId: k.id, langTarget: target(k.id), round: k.round })),
      Object.entries(saves)
        .filter(([id, saved]) => saved !== (cards.get(id)?.saved ?? false))
        .map(([id, saved]) => ({ termId: id, langTarget: target(id), saved })),
    );
  }, [store, stored, state.known, saves, cards]);

  // The end of the practice: its marks and saves go in one request (D-137); saves that couldn't be
  // kept say why.
  useEffect(() => {
    if (state.phase !== 'finished' || !store) return;
    void store.send().then((res) => {
      if (!res) return;
      const results = new Set(res.saved.map((r) => r.result));
      if (results.has('limit'))
        toast.show({ message: strings.practice.savedLimit(res.savedLimit) });
      else if (results.has('paused')) toast.show({ message: strings.practice.savedPaused });
      else if (results.has('daily_cap')) toast.show({ message: strings.practice.savedDailyCap });
    });
  }, [state.phase, store, toast]);

  // "Only N new cards in Home…" over the first card's top edge, until it is answered (FR-L8): a
  // toast there sat in the narrow gap above the buttons and went by unseen.
  const notice = (location.state as PracticeStartNotice | null)?.insufficient;
  const [noticeOpen, setNoticeOpen] = useState(Boolean(notice));
  if (noticeOpen && (state.round !== 1 || state.index !== 0)) setNoticeOpen(false);

  // After Don't know, Next receives focus (FR-L28).
  useEffect(() => {
    if (state.phase === 'revealed') nextRef.current?.focus();
  }, [state.phase, state.index, state.round]);

  // The swipe hint showing now (D-135), and the directions already shown on the current card.
  const [swipeHint, setSwipeHint] = useState<{ key: number; dirs: SwipeHintDirs } | null>(null);
  const endSwipeHint = useCallback(() => setSwipeHint(null), []);
  const hintShownOn = useRef<{ card: string; dirs: Set<SwipeDir> }>({ card: '', dirs: new Set() });
  // The Flip hint showing now (D-136), and whether this device has used Flip yet.
  const [flipHint, setFlipHint] = useState<number | null>(null);
  const endFlipHint = useCallback(() => setFlipHint(null), []);
  const [flipLearned, setFlipLearned] = useState(isFlipLearned);

  const act = useCallback(
    (type: PracticeActionType, swiped = false) => {
      if (!canDispatch(state, type)) return;
      // Each action's own sound (D-207), whether by button, key or swipe; Next moving on by itself
      // after its countdown sounds like a press on it too (D-209).
      const cue = (
        {
          KNOW: 'know',
          KNOW_AGAIN: 'knowAgain',
          DONT_KNOW: 'dontKnow',
          // Uncovering rises, covering again falls (D-210).
          TOGGLE_HINTS: state.hintsShown ? 'hintCover' : 'hint',
          FLIP: 'flip',
          NEXT: swiped ? 'swipeNext' : 'next',
          BACK: swiped ? 'swipeBack' : 'back',
          CONTINUE: 'start',
        } as Partial<Record<PracticeActionType, Cue>>
      )[type];
      if (cue) playCue(cue);
      setSwipeHint(null);
      setFlipHint(null);
      // Flip used once (tap or key): no more Flip hints on this device (D-136).
      if (type === 'FLIP') {
        markFlipLearned();
        setFlipLearned(true);
      }
      const id = currentCardId(state);
      // On a card reached with Back the answer can change (FR-L29a); only changes reach the queue.
      const before = id === null ? null : answerOf(state, id);
      // Know · ask again is never recorded (FR-L27a): leaving a Know for it drops the Know.
      if ((type === 'DONT_KNOW' || type === 'KNOW_AGAIN') && id !== null && before === 'know')
        knownSink.onUnknow(id, cards.get(id)?.direction.langTarget ?? '');
      if ((type === 'KNOW' || type === 'KNOW_AGAIN') && id !== null) {
        const mark = { id, round: state.round };
        if (type === 'KNOW' && before !== 'know')
          knownSink.onKnow(mark, cards.get(id)?.direction.langTarget ?? '');
        // The green Know bursts like a firework at the "known" counter (D-103); the orange one
        // rolls up like paper and flies into it (PRD §9.4, D-094).
        const known = cards.get(id);
        const from = cardRef.current?.getBoundingClientRect();
        const to = counterRef.current?.getBoundingClientRect();
        // The last card of a round leads to the break or the summary, which have no counter to fly
        // to: no animation there (it would play over that screen).
        const lastOfRound = state.index === state.order.length - 1;
        if (known && from && to && motionAllowed() && !lastOfRound) {
          setRoll({
            key: Date.now(),
            card: known,
            side: state.side,
            hintsShown: state.hintsShown,
            again: type === 'KNOW_AGAIN',
            kind: type === 'KNOW' ? 'firework' : 'roll',
            rect: { top: from.top, left: from.left, width: from.width, height: from.height },
            dx: to.left + to.width / 2 - (from.left + from.width / 2),
            dy: to.top + to.height / 2 - (from.top + from.height / 2),
          });
        }
      }
      if (type === 'BACK') {
        const offCard = state.phase === 'roundBreak' || state.phase === 'finished';
        const to = (offCard ? state.order.length : state.index) - 1;
        const answer = answerOf(state, state.order[to]!);
        setAnnouncement(
          strings.card.backTo(
            to + 1,
            state.order.length,
            answer === 'know'
              ? strings.card.answeredKnow
              : answer === 'knowAgain'
                ? strings.card.answeredKnowAgain
                : answer === 'dontKnow'
                  ? strings.card.answeredDontKnow
                  : null,
          ),
        );
      }
      // "I don't know" with the back already up moves on at once, like Next (D-228).
      const movesOn = type === 'DONT_KNOW' && dontKnowMovesOn(state);
      // "I don't know" sends a red loop around the card (D-106); moving on drops it.
      if (type === 'DONT_KNOW' && !movesOn)
        setTracedCard(`${state.round}-${state.index}-${Date.now()}`);
      if (type === 'NEXT' || type === 'BACK' || type === 'CONTINUE' || movesOn) setTracedCard(null);
      if (type === 'FLIP') {
        setFlipped(true);
        setFlippedCard(`${state.round}-${state.index}`);
        setAnnouncement(
          state.side === 'front' ? strings.card.showingBack : strings.card.showingFront,
        );
      }
      if (type === 'DONT_KNOW' && state.side === 'front') setAnnouncement(strings.card.showingBack);
      if (type === 'TOGGLE_HINTS')
        setAnnouncement(state.hintsShown ? strings.card.hintsHidden : strings.card.hintsShown);
      // A new round after the celebration means the practice will be completed anew: celebrate
      // (and fly the crown) again when it ends (FR-L32a).
      if (type === 'CONTINUE') setCelebrated(false);
      // The slide between cards (D-110). A swipe has already moved the old card out; the last card
      // of a round leads to the break or the summary, and the break has no card to slide.
      if (type === 'NEXT' || type === 'BACK' || type === 'KNOW' || type === 'KNOW_AGAIN' || movesOn)
        setEnterFrom(type === 'BACK' ? 'left' : type === 'NEXT' || movesOn ? 'right' : 'know');
      if (type === 'CONTINUE') setEnterFrom('rise');
      const onCard = state.phase === 'deciding' || state.phase === 'revealed';
      const lastOfRound = state.index === state.order.length - 1;
      const shown = id === null ? undefined : cards.get(id);
      const from = cardRef.current?.getBoundingClientRect();
      const leaves = type === 'BACK' || ((type === 'NEXT' || movesOn) && !lastOfRound);
      if (leaves && onCard && !swiped && shown && from && id !== null && motionAllowed()) {
        setSlide({
          key: Date.now(),
          card: shown,
          side: state.side,
          hintsShown: state.hintsShown,
          // The card leaving after "I don't know" shows that answer already.
          answer: movesOn ? 'dontKnow' : answerOf(state, id),
          rect: { top: from.top, left: from.left, width: from.width, height: from.height },
          to: type === 'BACK' ? 'right' : 'left',
        });
      }
      dispatch({ type });
    },
    [state, cards, knownSink],
  );

  // A guest tapped the locked green button, or pressed K: "Sign-in required" covers that button
  // for 1.5 seconds (D-043), rather than a toast that would cover the orange one on phones.
  const [lockedTip, setLockedTip] = useState(false);
  const lockedTimer = useRef<number | undefined>(undefined);
  const showLocked = useCallback(() => {
    playCue('locked');
    setLockedTip(true);
    window.clearTimeout(lockedTimer.current);
    lockedTimer.current = window.setTimeout(() => setLockedTip(false), LOCKED_TIP_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(lockedTimer.current), []);

  // A press on a button that is off (or its key): the buttons that are on pump and shine, Back and
  // Next included, to show what the app expects now. Again on each press.
  const [blockedNudge, setBlockedNudge] = useState<number | null>(null);
  const blockedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(blockedTimer.current), []);
  const nudgeOthers = useCallback(() => {
    // The "no" sound of a blocked swipe or a button that is off (D-207), also without motion.
    playCue('blocked');
    if (!motionAllowed()) return;
    window.clearTimeout(blockedTimer.current);
    // Drop the classes for a moment, so a nudge already playing starts over.
    setBlockedNudge(null);
    blockedTimer.current = window.setTimeout(() => {
      setBlockedNudge(Date.now());
      blockedTimer.current = window.setTimeout(() => setBlockedNudge(null), NUDGE_MS);
    }, RESTART_MS);
  }, []);

  // The bookmark (FR-L80–83): saves stay in the store until the end; guests and a paused switch get
  // a 2-second message instead.
  const [bookmarkTip, setBookmarkTip] = useState<string | null>(null);
  const bookmarkTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(bookmarkTimer.current), []);
  const showBookmarkTip = useCallback((message: string) => {
    setBookmarkTip(message);
    window.clearTimeout(bookmarkTimer.current);
    bookmarkTimer.current = window.setTimeout(() => setBookmarkTip(null), BOOKMARK_TIP_MS);
  }, []);
  const currentId = currentCardId(state);
  const currentCard = currentId === null ? undefined : cards.get(currentId);
  const isSaved = (termId: string) => saves[termId] ?? cards.get(termId)?.saved ?? false;
  const bookmarkState: BookmarkState = stored.isGuest
    ? 'guest'
    : currentCard && isSaved(currentCard.termId)
      ? 'saved'
      : stored.savingEnabled
        ? 'unsaved'
        : 'paused';
  const toggleSave = useCallback(() => {
    if (!currentCard) return;
    if (stored.isGuest) return showBookmarkTip(strings.card.saveSignIn);
    const next = !isSaved(currentCard.termId);
    if (next && !stored.savingEnabled) return showBookmarkTip(strings.card.savePaused);
    setSaves((v) => ({ ...v, [currentCard.termId]: next }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCard, stored, showBookmarkTip, saves]);

  const onShortcut = useCallback(
    (action: PracticeActionType | 'ENTER' | 'SAVE' | 'LISTEN') => {
      if (paused) return; // a question or "Fix this card" is open
      if (action === 'SAVE') return toggleSave();
      // L: the speaker on the face shown, when it has one (D-184).
      if (action === 'LISTEN')
        return cardRef.current
          ?.querySelector<HTMLButtonElement>('.flip-card__face:not([inert]) [data-listen]')
          ?.click();
      // "Never show again" needs signing in (D-042); K says so, like tapping the button (D-043).
      if (action === 'KNOW' && stored.isGuest) return showLocked();
      // The key of a button that is off nudges the ones that are on, like pressing it.
      const button = action === 'ENTER' && state.phase !== 'roundBreak' ? 'NEXT' : action;
      const onCard = state.phase === 'deciding' || state.phase === 'revealed';
      if (onCard && isBarAction(button) && !canDispatch(state, button)) return nudgeOthers();
      if (action === 'ENTER') act(state.phase === 'roundBreak' ? 'CONTINUE' : 'NEXT');
      else if (action === 'STOP')
        setConfirmLeave(true); // Esc: the same question as Home
      else act(action);
    },
    [act, state, paused, stored.isGuest, showLocked, toggleSave, nudgeOthers],
  );
  usePracticeShortcuts(onShortcut);

  // The knock on the glass (D-137, D-138): every few minutes of an idle spell (the practice's own
  // setting), once per knock time, only while the page is seen, on a card or the round break (never
  // the summary). Other hints wait while it plays.
  const [knockedFor, setKnockedFor] = useState<string | null>(null);
  const roundBreakRef = useRef<HTMLDivElement>(null);
  const knockKey = `${idle.lastActivity}-${idle.knockNumber}`;
  const knock =
    idle.stage === 'knock' &&
    knockedFor !== knockKey &&
    (state.phase === 'deciding' || state.phase === 'revealed' || state.phase === 'roundBreak') &&
    !paused &&
    document.visibilityState === 'visible'
      ? knockKey
      : null;
  const endKnock = useCallback(() => setKnockedFor(knockKey), [knockKey]);

  const nudging = useNudge(
    `${state.round}-${state.index}-${state.phase}-${state.side}-${state.hintsShown}`,
    state.index < NUDGE_CARDS,
    // Waits while the Flip hint or the knock plays, so they don't move at once (D-136, D-137).
    !paused && motionAllowed() && flipHint === null && knock === null,
  );

  // After "I don't know", Next counts down and moves on by itself; any tap, key or scroll stops
  // it (D-069). Only in the Revealed phase, not on a card reached with Back.
  const nextSeconds = stored.nextSeconds ?? DEFAULT_NEXT_SECONDS;
  const next = useCountdown(nextSeconds, () => act('NEXT'), {
    enabled: state.phase === 'revealed',
    paused,
    resetKey: `${state.round}-${state.index}-${state.phase}`,
  });

  const progress = practiceProgress(state);
  const id = currentCardId(state);
  const card = id === null ? undefined : cards.get(id);
  // The chip shows the answer given to this card: right after "I don't know" (both faces, D-104),
  // and on a card that already had an answer when it came up (reached with Back).
  const shownAnswer =
    id !== null && (state.phase === 'deciding' || state.phase === 'revealed')
      ? answerOf(state, id)
      : null;
  // Next sits on the right in every language (D-096): swipe left for Next, right for Back.
  const [swipeLeft, swipeRight] = ['NEXT', 'BACK'] as const;
  const canLeft = canDispatch(state, swipeLeft);
  const canRight = canDispatch(state, swipeRight);
  const swipeRef = useSwipe({
    canLeft,
    canRight,
    // A swipe by the user means that direction is learned: no more hints for it (D-135).
    onLeft: () => {
      markSwipeLearned('left');
      act(swipeLeft, true);
    },
    onRight: () => {
      markSwipeLearned('right');
      act(swipeRight, true);
    },
    enabled: !paused,
    animate: motionAllowed(),
    // The way that isn't possible: the buttons that are on nudge, like a press on one that's off.
    onBlocked: nudgeOthers,
  });
  // The element the swipe moves; the hint moves it the same way.
  const swipeBox = useRef<HTMLDivElement>(null);
  const setSwipeBox = useCallback(
    (el: HTMLDivElement | null) => {
      swipeBox.current = el;
      return swipeRef(el);
    },
    [swipeRef],
  );

  // The swipe hint (D-135): on a touch screen, once the card has settled, for the directions that
  // just became available and the device hasn't learned yet. Never over a dialog or an animation.
  const touch = useMediaQuery(TOUCH_QUERY);
  const onCardNow = state.phase === 'deciding' || state.phase === 'revealed';
  const cardKey = `${state.round}-${state.index}`;
  const busy =
    paused ||
    knock !== null ||
    roll !== null ||
    slide !== null ||
    swipeHint !== null ||
    flipHint !== null;
  useEffect(() => {
    if (!touch || !onCardNow || busy) return;
    const shown = hintShownOn.current;
    if (shown.card !== cardKey) hintShownOn.current = { card: cardKey, dirs: new Set() };
    const available = { left: canLeft, right: canRight };
    if (!pickSwipeHint(available, readSwipeHintSeen(), hintShownOn.current.dirs)) return;
    const timer = window.setTimeout(() => {
      const dirs = pickSwipeHint(available, readSwipeHintSeen(), hintShownOn.current.dirs);
      if (!dirs) return;
      if (dirs !== 'right') hintShownOn.current.dirs.add('left');
      if (dirs !== 'left') hintShownOn.current.dirs.add('right');
      recordSwipeHintShown(dirs);
      setSwipeHint({ key: Date.now(), dirs });
    }, SWIPE_HINT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [touch, onCardNow, busy, cardKey, canLeft, canRight]);

  // The Flip hint (D-136): on an unanswered card front, until Flip has been used on this device.
  // First after a short wait without a tap or key, then again a while after each one ends.
  const flipWaiting =
    !flipLearned &&
    state.phase === 'deciding' &&
    state.side === 'front' &&
    id !== null &&
    answerOf(state, id) === null;
  const flipRuns = useRef<{ card: string; count: number }>({ card: '', count: 0 });
  // Any tap or key restarts the wait.
  const [activity, setActivity] = useState(0);
  useEffect(() => {
    if (!flipWaiting || flipHint !== null) return;
    const bump = () => setActivity((n) => n + 1);
    document.addEventListener('pointerdown', bump, true);
    document.addEventListener('keydown', bump, true);
    return () => {
      document.removeEventListener('pointerdown', bump, true);
      document.removeEventListener('keydown', bump, true);
    };
  }, [flipWaiting, flipHint]);
  useEffect(() => {
    if (!flipWaiting || busy) return;
    if (flipRuns.current.card !== cardKey) flipRuns.current = { card: cardKey, count: 0 };
    const wait = flipRuns.current.count === 0 ? FLIP_HINT_FIRST_MS : FLIP_HINT_REPEAT_MS;
    const timer = window.setTimeout(() => {
      flipRuns.current.count += 1;
      setFlipHint(Date.now());
    }, wait);
    return () => window.clearTimeout(timer);
  }, [flipWaiting, busy, cardKey, activity]);

  const slideGhost = slide && <SlideGhost key={slide.key} slide={slide} onDone={clearSlide} />;
  const ghost = !roll ? null : roll.kind === 'firework' ? (
    <FireworkGhost key={roll.key} roll={roll} onDone={clearRoll} />
  ) : (
    <RollGhost key={roll.key} roll={roll} onDone={clearRoll} />
  );
  const [progressHead, progressKnown] = splitKnown(
    strings.practice.progress(
      progress.round,
      progress.cardNumber,
      progress.roundSize,
      progress.knownCount,
    ),
  );

  // "Back to Home?" on the practice screen and on the break between rounds (FR-L30a, D-067).
  const leaveDialog = confirmLeave && (
    <ConfirmDialog
      title={strings.practice.homeConfirmTitle}
      body={strings.practice.homeConfirmBody}
      confirmLabel={strings.practice.yes}
      cancelLabel={strings.practice.no}
      // Home (or Esc) most likely means it: Yes is the default. A Back, often the iPhone's edge
      // swipe by accident, most likely doesn't: No is (D-173).
      defaultAnswer={backBlocker.state === 'blocked' ? 'cancel' : 'confirm'}
      onConfirm={() => {
        setConfirmLeave(false);
        // A caught Back is let go of: the practice ends the way Home → Yes ends it.
        if (backBlocker.state === 'blocked') backBlocker.reset();
        // Home → Yes ends the practice: what was marked goes now (D-137).
        void store?.send();
        act('STOP');
      }}
      onCancel={() => {
        setConfirmLeave(false);
        // "No" after a Back: stay on the practice.
        if (backBlocker.state === 'blocked') backBlocker.reset();
      }}
    />
  );

  // The round break and the summary: Home (the version under it) and the language switch at the
  // top left in every language, as in the practice header, for one look across the screens
  // (D-123, D-124, D-125). Their Home buttons in the middle stay.
  const topBar = (onHome: () => void) => (
    <div className="flex h-11 items-center gap-2 md:gap-4 ltr:flex-row-reverse ltr:justify-end rtl:justify-end">
      <SoundSwitch className="rounded-[var(--radius-practice)]" />
      <LanguageSwitch className="rounded-[var(--radius-practice)]" />
      <div className="relative flex shrink-0 items-center">
        <AppVersion className="absolute top-full left-1/2 mt-1 -translate-x-1/2 text-[10px] leading-none md:text-xs" />
        <button
          type="button"
          onClick={onHome}
          aria-label={strings.nav.home}
          title={strings.nav.home}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-practice)] border border-border text-text transition-colors hover:border-accent hover:text-accent"
        >
          <HomeIcon />
        </button>
      </div>
    </div>
  );

  if (state.phase === 'roundBreak') {
    return (
      // The same frame as the card screen (width, side and top padding), so Home and the language
      // switch stay exactly in place when moving between the screens (D-126); the content keeps
      // its own narrower column.
      <main id="main" className={LOOP_FRAME}>
        {topBar(() => setConfirmLeave(true))}
        <div ref={roundBreakRef} className={`relative ${LOOP_COLUMN}`}>
          <RoundBreak
            round={state.round + 1}
            remaining={progress.remaining}
            knew={progress.roundSize - progress.remaining}
            total={progress.roundSize}
            onContinue={() => act('CONTINUE')}
            onBack={() => act('BACK')}
            onHome={() => setConfirmLeave(true)}
            paused={confirmLeave}
            seconds={stored.continueSeconds ?? DEFAULT_CONTINUE_SECONDS}
            animatePath={roundShown !== state.round}
            onPathAnimated={() => setRoundShown(state.round)}
          />
          {knock !== null && (
            <GlassKnock
              key={knock}
              card={roundBreakRef}
              animate={motionAllowed()}
              onDone={endKnock}
            />
          )}
        </div>
        {leaveDialog}
      </main>
    );
  }
  if (state.phase === 'finished') {
    return (
      <main id="main" className={LOOP_FRAME}>
        {topBar(() => {
          // Leaving the summary ends the finished practice (FR-L33).
          clearPractice();
          navigate('/');
        })}
        <div className={LOOP_COLUMN}>
          <FinishedScreen
            stored={stored}
            summary={practiceSummary(state)}
            terms={summaryTerms(state.known, cards)}
            onBack={() => act('BACK')}
            celebrate={!celebrated}
            onCelebrated={markCelebrated}
          />
        </div>
      </main>
    );
  }
  if (!card) return null;

  return (
    <main
      id="main"
      className="mx-auto flex h-dvh w-full max-w-[1100px] flex-col gap-5 px-4 pt-4 md:h-auto md:min-h-dvh md:gap-10 md:px-8 md:pt-8"
    >
      {/* Home and the language switch on the left in every language, English too (D-123): the
          counter on the right. */}
      <header className="relative flex items-center justify-between gap-2 min-[420px]:gap-3 ltr:flex-row-reverse">
        <RoundBar state={state} />
        {/* A little smaller on narrow phones, so the counter fits on one line beside the language
            switch and Home (D-122). */}
        <p
          className="flex items-center gap-2 text-[13px] font-medium min-[420px]:gap-3 min-[420px]:text-base md:text-xl"
          data-testid="progress"
        >
          {/* On phones the logo makes way for Home, the language and sound switches (D-139), so the
              progress stays on one line. */}
          <LogoMark className="hidden h-8 w-8 shrink-0 min-[420px]:block md:h-10 md:w-10" />
          <span>
            {progressHead}
            <span
              ref={counterRef}
              key={progress.knownCount}
              className={`inline-block ${roll ? `count-pop ${roll.again ? 'count-pop--again' : ''} ${roll.kind === 'firework' ? 'count-pop--firework' : ''}` : ''}`}
            >
              {progressKnown}
            </span>
          </span>
        </p>
        <div className="flex items-center gap-2 md:gap-4 ltr:flex-row-reverse">
          <ShortcutsMenu signedIn={!stored.isGuest} />
          <SoundSwitch className="rounded-[var(--radius-practice)]" />
          {/* The language, switchable throughout the practice loop (D-122). */}
          <LanguageSwitch className="rounded-[var(--radius-practice)]" />
          {/* The version, centred just below Home (above the card), on phones and desktop alike
              (D-093): it takes no width, so the progress stays on one line. */}
          <div className="relative flex shrink-0 items-center">
            <AppVersion className="absolute top-full left-1/2 mt-1 -translate-x-1/2 text-[10px] leading-none md:text-xs" />
            <button
              type="button"
              onClick={() => setConfirmLeave(true)}
              aria-label={strings.nav.home}
              title={strings.nav.home}
              // The only way out of a practice now (D-072): a clear bordered button, not a faint link;
              // a house, not the word (D-086).
              className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[var(--radius-practice)] border border-border text-text transition-colors hover:border-accent hover:text-accent"
            >
              <HomeIcon />
            </button>
          </div>
        </div>
        {leaveDialog}
      </header>

      <div
        key={`${state.round}-${state.index}`}
        ref={cardRef}
        className={`card-enter card-enter--${enterFrom} relative flex min-h-0 flex-1 flex-col md:h-[clamp(420px,58vh,600px)] md:flex-none`}
      >
        {/* The knock's tilt and glow go on this box, not the outer one: taking its animation off
            the outer box would replay the slide-in, so the card would slide out and back (D-225). */}
        <div
          ref={knockBox}
          className="relative flex min-h-0 flex-1 flex-col"
          data-testid="knock-box"
        >
          {/* The swipe moves this inner box: the rise-in animation owns the outer one's transform.
            Vertical drags stay with the page (touch-action: pan-y). */}
          <div ref={setSwipeBox} className="relative flex min-h-0 flex-1 touch-pan-y flex-col">
            <FlipCard
              card={card}
              side={state.side}
              hintsShown={state.hintsShown}
              onFlip={() => act('FLIP')}
              onToggleHints={() => act('TOGGLE_HINTS')}
              answer={shownAnswer}
              // The same pop and tilt right after "I don't know" and on a card reached with Back (D-161).
              answerAnimated
              // The term flies to its chip on the back as the card turns, and back (D-162).
              termAnimated
              coverLearned={coverLearned}
              onCoverLearned={learnCover}
              pulse={!flipped && motionAllowed()}
              trace={tracedCard?.startsWith(`${state.round}-${state.index}-`) ?? false}
              nudging={
                state.side === 'front' && flippedCard !== `${state.round}-${state.index}`
                  ? nudging
                  : null
              }
              bookmark={{ state: bookmarkState, onPress: toggleSave, message: bookmarkTip }}
              onFix={isAdmin ? () => setFixing(card) : null}
            />
          </div>
          {knock !== null && (
            <GlassKnock key={knock} card={knockBox} animate={motionAllowed()} onDone={endKnock} />
          )}
        </div>
        {swipeHint && (
          <SwipeHint
            key={swipeHint.key}
            dirs={swipeHint.dirs}
            card={swipeBox}
            animate={motionAllowed()}
            onDone={endSwipeHint}
          />
        )}
        {flipHint !== null && (
          <FlipHint
            key={flipHint}
            container={cardRef}
            animate={motionAllowed()}
            onDone={endFlipHint}
          />
        )}
        {noticeOpen && notice && (
          // Centred on the card's top edge, clear of the keys in its corners; it leaves with the
          // first card.
          <p
            role="status"
            data-testid="start-notice"
            className="pointer-events-none absolute top-0 left-1/2 z-20 w-max max-w-[calc(100%-7rem)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-hint/60 bg-surface-2 px-3 py-1 text-center text-xs font-medium text-hint shadow-[0_4px_16px_rgba(0,0,0,0.4)] md:text-sm"
          >
            {insufficientText(notice)}
          </p>
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <p className="sr-only" aria-live="polite">
        {next.counting ? strings.practice.nextIn(nextSeconds) : ''}
      </p>

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-4 bg-gradient-to-t from-bg via-bg to-transparent px-4 pt-0 pb-4 md:relative md:mx-0 md:bg-none md:px-0 md:pb-8">
        <ButtonBar
          state={state}
          onAction={act}
          nextRef={nextRef}
          signedIn={!stored.isGuest}
          onLocked={showLocked}
          lockedTip={lockedTip}
          onSignIn={startGoogleSignIn}
          nudging={blockedNudge !== null ? 'full' : nudging}
          nudgeAll={blockedNudge !== null}
          onBlocked={nudgeOthers}
          nextCountdown={
            next.counting ? { left: next.left, running: next.running, seconds: nextSeconds } : null
          }
        />
      </div>
      {ghost}
      {slideGhost}
      {fixing && (
        <Suspense fallback={null}>
          <CardFixSheet
            card={{
              termId: fixing.termId,
              text: fixing.front.text,
              langSource: fixing.direction.langSource,
              langTarget: fixing.direction.langTarget,
              sourceDir: fixing.direction.sourceDir,
            }}
            backPressed={backWhileFixing}
            onBackSeen={() => backBlocker.reset?.()}
            onFixed={(fresh) => {
              // Fixed: the card shows as it is now. No longer playable: it stays as it was here.
              if (!fresh) return;
              setCardList((list) =>
                list.map((c) => (c.termId === fresh.termId ? { ...c, ...fresh } : c)),
              );
            }}
            onOpenEditor={(path) => {
              awayInEditor = {
                termId: fixing.termId,
                langTarget: fixing.direction.langTarget,
                practiceToken: stored.practiceToken,
              };
              setFixing(null);
              // "← Back to the practice" in the editor (the back-link rule, D-157).
              void navigate(path, { state: backState('the practice', '/practice') });
            }}
            onClose={() => {
              setFixing(null);
              // Back to the ✎ on the face shown, for the keyboard.
              window.requestAnimationFrame(() =>
                cardRef.current
                  ?.querySelector<HTMLButtonElement>(
                    '.flip-card__face:not([inert]) [data-fix-card]',
                  )
                  ?.focus({ preventScroll: true }),
              );
            }}
          />
        </Suspense>
      )}
    </main>
  );
}

/** "Round 1 · Card 2/5 · 1 known" → ["Round 1 · Card 2/5 · ", "1 known"]: the counter is the target. */
function splitKnown(text: string): [string, string] {
  const at = text.lastIndexOf(' · ') + 3;
  return [text.slice(0, at), text.slice(at)];
}

/** The roll is skipped for "reduce motion" (and where it can't be detected, e.g. tests). */
function motionAllowed(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
}

type FinishedProps = {
  stored: StoredPractice;
  summary: ReturnType<typeof practiceSummary>;
  terms: SummaryTermLists;
  onBack: () => void;
  celebrate: boolean;
  onCelebrated: () => void;
};

/**
 * The summary (FR-L32). "New practice" starts the next practice with the same choices right away; it
 * waits while the home data loads, and if it can't load it falls back to the start card, pre-filled.
 * One Summary throughout, so the celebration never restarts.
 */
function FinishedScreen({ stored, ...rest }: FinishedProps) {
  const meta = useQuery(homeQuery);
  const navigate = useNavigate();
  const session = useSession();
  // The signed-in state now, not when the practice started (a guest may have signed in since).
  const isGuest = session.loading ? stored.isGuest : session.isGuest;
  const { start, starting, error, offerSignIn, setError, containerRef } = useStartPractice({
    meta: meta.data,
    isGuest,
  });
  const newPractice = () => {
    if (!meta.data) {
      clearPractice();
      navigate('/', { state: { selection: stored.selection } });
      return;
    }
    void start(stored.selection, { replace: true }).then((result) => {
      if (result === 'empty') setError(strings.summary.nothingLeft);
    });
  };
  return (
    <Summary
      {...rest}
      isGuest={stored.isGuest}
      onHome={() => {
        // Leaving the summary ends the finished practice (FR-L33, D-123).
        clearPractice();
        navigate('/');
      }}
      onNewPractice={newPractice}
      newPracticeDisabled={meta.isPending}
      starting={starting}
      startingLabel={isGuest ? strings.setup.botCheck : strings.setup.starting}
      error={error}
      offerSignIn={offerSignIn}
      turnstileRef={containerRef}
    />
  );
}
