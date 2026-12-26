/**
 * The English UI strings (PRD §9.8, D-080). `strings.he.ts` has the same keys (typechecked); the
 * app reads the active ones through `strings.ts`.
 */
export const en = {
  /** The document's language and direction, and the language switch on the Home page (D-080, D-083). */
  locale: {
    lang: 'en',
    dir: 'ltr',
    /** The switch shows the other language's short code, in that language; its name is the full name. */
    switchLabel: 'עב',
    switchName: 'עברית',
    switchLang: 'he',
    metaDescription: 'Learn words and expressions in short practices that shrink as you learn.',
  },
  /** Language names by code, in this UI language; other codes use the name from the server. */
  app: {
    name: 'FlipGloss',
    tagline: 'Learn words and expressions effectively',
  },
  /** The ✕ at the end of a text field: empties it (D-268). */
  field: {
    clear: 'Clear',
    clearNamed: (name: string) => `Clear ${name}`,
  },
  nav: {
    version: 'Version',
    home: 'Home',
    /** On a page opened by a link on another page: the way back to it (D-157). */
    backTo: (page: string) => `Back to ${page}`,
    /** The sound switch's name (its tooltip says on or off). */
    sound: 'Sound',
    signIn: 'Sign-in with Google',
    /** The Home page's sign-in button on phones, to leave room for the language switch (D-083). */
    signInShort: 'Sign-in',
    /** The link that starts a sentence in a toast (D-043). */
    signInLink: 'Sign-in',
    signOut: 'Sign out',
    accountMenu: 'Account menu',
    knownTerms: 'My known terms',
    savedCards: 'My saved cards',
    account: 'Account',
    admin: 'Admin',
    privacy: 'Privacy',
    /** The footer link to the third-party licenses page (D-099, D-160). */
    licenses: 'Licenses',
    github: 'GitHub',
    skipToContent: 'Skip to content',
    maintenance: 'FlipGloss is under maintenance.',
  },
  /** On a phone, after the first practice (D-265). */
  install: {
    label: 'Add to Home Screen',
    text: 'Add FlipGloss to your Home Screen: it opens full screen, like an app',
    install: 'Install',
    how: 'How?',
    step1: 'In Safari, tap Share',
    step2: 'Choose “Add to Home Screen”',
  },
  landing: {
    /** The admins' "+" key on the Home page (D-274): opens the quick-term panel. */
    quickTerm: 'Add a quick term',
    heroTitle: 'Learn words and expressions effectively',
    /** A line under the title, a little smaller; none in English (D-170). */
    heroSubtitle: '',
    /** Under the word on the card a guest can flip: what each side of a card shows (D-254); the
        pulsing Flip button says it turns (D-264). */
    demoFront: 'This side shows the term to learn',
    demoBack: 'This side shows its translation or gloss',
    /** The name of the two links under a learner's deck, on phones. */
    myCards: 'My cards and terms',
    howItWorks: 'How it works',
    /** Over the answer buttons, in one row: they are examples, not buttons (D-264). */
    afterCard: 'For each card, tap one of the buttons:',
    /** The example's piles of cards, smaller every round. */
    afterRound: 'After each round',
    allKnown: 'All known',
    afterRoundNote: 'Only what you didn’t know comes back, until nothing is left.',
    /** What signing in adds (FR-L9). */
    signInMore: 'Sign in to get more',
    gainKnown: 'The terms you know are remembered',
    /** `total`: every card in the direction, formatted (D-264). */
    gainTopics: (total: string, max: number) => `All ${total} terms, up to ${max} cards at a time`,
    gainSaved: 'Save cards and practise only them',
    /** Under the slogan, for everyone (D-036). */
    registeredUsersLabel: 'Registered users:',
  },
  setup: {
    /** The start card's name, for screen readers. */
    title: 'Your practice',
    direction: 'Direction',
    directionTranslation: (from: string, to: string) => `${from} → ${to} (trans.)`,
    topic: 'Topic',
    /** No topic filter: every term (D-039; was "General"). */
    general: 'All topics',
    /** The cards guests play (D-038); admins can pick it too, to check it. */
    sampleSet: 'Sample set',
    /** The learner's saved cards in this direction, known ones too (FR-L85). */
    savedCards: 'Saved cards',
    amount: 'Cards per practice',
    /** The − and + beside the amount. */
    fewerCards: 'Fewer cards',
    moreCards: 'More cards',
    cards: (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`,
    /** After the cards the practice will deal, shown large: "10 cards" (D-285). */
    cardsWord: (n: number) => (n === 1 ? 'card' : 'cards'),
    /** Shown large when the selection has no cards left (its box below says why). */
    noCards: 'No cards',
    reset: 'Reset to defaults',
    start: 'Start a practice',
    starting: 'Starting…',
    /** Under a guest's Start, then "· 1,240 with sign-in", the count in yellow (D-264). */
    guestNote: (n: number) => `${n} sample cards now`,
    withSignIn: 'with sign-in',
    /** Beside "10 cards", the count in yellow between them: "of 1,240 new" (D-285). */
    ofPrefix: 'of',
    newSuffix: (_n: number) => 'new',
    savedSuffix: (_n: number) => 'saved',
    /** Beside the large number when the practice takes every card there is. */
    allLeft: 'all that’s left',
    allSaved: 'all your saved cards',
    checking: 'Checking…',
    guestAmountLocked: 'Guests always get 5 cards',
    /** After the "Sign-in" link, over the Cards per practice field (D-043, D-070): "Sign-in to change". */
    guestAmountToast: 'to change',
    signInToStart: 'Sign-in to start',
    emptyTitle: 'You know every card in this selection 🎉',
    emptyBody: 'Change the selection, or open My known terms to bring some back.',
    emptyKnownLink: 'My known terms',
    emptySavedTitle: 'No saved cards in this direction',
    emptySavedBody: 'Tap {bookmark} on a card during a practice to keep it here.',
    emptyGuestTitle: 'No cards for this selection yet',
    emptyGuestBody: 'Try a different language or type.',
    botCheck: 'Checking that you’re human…',
    botCheckFailed: 'The security check didn’t pass. Please try again.',
    genericError: 'Something went wrong. Please try again.',
    loadFailed: 'Something went wrong.',
    /** The free plan's daily database limit is used up (D-304); the time is in this device's zone. */
    dailyLimit: (time: string) =>
      `FlipGloss has reached today’s limit. It will work again at ${time}.`,
    retry: 'Try again',
    genericRetrying: 'Something went wrong. Refreshing in 2 seconds.',
    directionOff: 'This direction isn’t available right now. Please choose another one.',
    dailyCap: (remaining: number) =>
      remaining > 0
        ? `You’ve reached today’s card limit. You can still get ${remaining} ${remaining === 1 ? 'card' : 'cards'} today: choose a smaller amount.`
        : 'You’ve reached today’s card limit. Come back tomorrow!',
    sessionExpired: 'Your session has ended. Please sign-in again.',
    /** The server's refusals, in the UI language (D-080). */
    /** A guest's daily limit (D-191): `time` is when it starts again, in the visitor's time zone. */
    guestDailyLimit: (limit: number | null, time: string | null, today: boolean) =>
      `You’ve used today’s ${limit === null ? '' : `${limit} `}free practices. Sign in for more practices, or come back ${today ? 'later today' : 'tomorrow'}${time ? ` after ${time}` : ''}.`,
    guestsDisabled: 'Sign-in to start a practice.',
  },
  auth: {
    signInFailed: 'Sign-in didn’t complete. Please try again.',
    signInRefused:
      'We couldn’t sign you in with this Google account. You can keep learning as a guest.',
    dismiss: 'Dismiss',
    signInRequiredTitle: 'Sign-in to continue',
    signInRequiredBody: 'Sign-in with Google to see the terms you know and manage your account.',
  },
  undo: 'Undo',
  known: {
    title: 'My known terms',
    count: (n: number) => `${n} known ${n === 1 ? 'term' : 'terms'}`,
    search: 'Search',
    searchPlaceholder: 'Term or translation',
    direction: 'Direction',
    directionOption: (from: string, to: string) => `${from} → ${to}`,
    directionGloss: (name: string) => `${name} → ${name} (gloss)`,
    topic: 'Topic',
    sort: 'Sort',
    all: 'All',
    sortNewest: 'Newest first',
    sortOldest: 'Oldest first',
    sortAz: 'A → Z',
    alreadyKnew: 'Already knew',
    learnedHere: 'Learned here',
    multipleMeanings: 'Multiple meanings',
    knownOn: (date: string) => `Known ${date}`,
    noBack: '—',
    returnOne: 'Return to practice',
    returnSelected: (n: number) => `Return ${n} selected`,
    /** The same on phones. */
    returnCount: (n: number) => `Return ${n}`,
    returnAllFiltered: (n: number) => `Return all ${n}`,
    selectRow: (text: string, direction: string) => `Select ${text} (${direction})`,
    clearSelection: 'Clear selection',
    confirmTitle: (n: number) => `Return ${n} ${n === 1 ? 'term' : 'terms'} to practice?`,
    confirmBody: 'They will show up again in your future practices, in the directions shown.',
    confirm: 'Return them',
    cancel: 'Cancel',
    returned: (n: number) => `${n} ${n === 1 ? 'term is' : 'terms are'} back in practice`,
    /** Uncovered beside a row being swiped away (D-241). */
    returnSwipe: 'Return',
    /** Beside Undo: what was returned, and that it was. */
    termCount: (n: number) => `${n} terms`,
    returnedStatus: (_n: number) => 'Returned',
    undoReturn: (text: string) => `Undo: keep “${text}” known`,
    undoReturnMany: (n: number) => `Undo: keep ${n} terms known`,
    returnFailed: 'Couldn’t return the terms. Please try again.',
    loadMore: 'Load more',
    loading: 'Loading…',
    loadFailed: 'Couldn’t load your known terms.',
    retry: 'Try again',
    emptyTitle: 'No known terms yet',
    emptyBody:
      'When you press {know} on a card, the term lands here and stops appearing in practices in that direction (for example English → Hebrew). You can bring it back at any time.',
    noMatches: 'Nothing matches these filters.',
  },
  /** My saved cards (FR-L84). */
  saved: {
    title: 'My saved cards',
    /** Beside the title while a filter or a search is on. */
    matching: (n: number) => `${n} matching ${n === 1 ? 'card' : 'cards'}`,
    /** The counter, after "120 / 300" (D-247); at the limit, "full". */
    counterSaved: 'saved',
    counterFull: '· full',
    viewList: 'List',
    viewCards: 'Cards',
    view: 'View',
    removeLabel: (text: string) => `Remove “${text}” from saved cards`,
    /** Uncovered beside a row being swiped away (D-240). */
    remove: 'Remove',
    /** Under the removed term, beside the List / Cards switch for 7 s, with Undo (D-235). */
    removed: 'Removed',
    undoLabel: (text: string) => `Undo: keep “${text}”`,
    removeFailed: 'Couldn’t remove the card. Please try again.',
    savedOn: (date: string) => `Saved ${date}`,
    loadFailed: 'Couldn’t load your saved cards.',
    emptyTitle: 'No saved cards yet',
    emptyBody: 'Tap {bookmark} on a card to keep it here.',
    paused: 'Saving cards is paused for now. You can still view and remove your saved cards.',
    showHints: 'Show hints',
    hideHints: 'Hide hints',
    flip: (text: string) => `Flip “${text}”`,
  },
  account: {
    title: 'Account',
    admin: 'Admin',
    owner: 'Owner',
    signOutTitle: 'Sign out',
    signOutBody: 'Your known terms and saved cards stay in your account.',
    deleteTitle: 'Delete my account',
    deleteBody:
      'This permanently deletes your account, your known terms, your saved cards and your usage counters. It can’t be undone.',
    deleteConfirmLabel: 'Type DELETE to confirm',
    deleteButton: 'Delete my account',
    deleting: 'Deleting…',
    deleted: 'Your account was deleted.',
    deleteFailed: 'Couldn’t delete your account. Please try again.',
    lastAdmin: 'You are the last admin. Make another user an admin before deleting your account.',
  },
  privacy: {
    title: 'Privacy',
    intro: 'FlipGloss stores as little as it can. There are no tracking cookies.',
    storedTitle: 'What we store',
    stored: [
      'Your Google account id, email address, name and profile picture link, when you sign-in with Google.',
      'The terms you marked as known (the term, the direction you were learning, the round and the date).',
      'The cards you saved (the term, the direction and the date).',
      'A daily counter of the cards you were served, to keep the service fair for everyone.',
      'For guests: a daily counter of practices per network address. The address itself is never stored, only a one-way keyed hash of it.',
      'A sign-in session cookie (HttpOnly). It holds no personal data.',
      'An audit log, kept to protect the service. About you, it records only when you reach a usage limit (your user id, or for guests the hashed network address), when you delete your account, and admin changes to your account (role, ban or saved-cards limit). These entries are deleted after one month. It holds no IP addresses.',
      'Technical request logs kept for a few days by our hosting provider, Cloudflare. They may include your IP address and browser details.',
      'Backups of the above: our database provider’s own backup history, and an encrypted daily copy stored with GitHub. Both are kept for up to 30 days.',
    ],
    whyTitle: 'Why',
    why: 'To remember which terms you already know and which cards you saved, to keep you signed in, and to protect the service from bulk copying and abuse.',
    notTitle: 'What we don’t store',
    not: 'Your Google password or Google tokens, your IP address or browser details (other than in Cloudflare’s request logs above), or anything about what you do on other sites.',
    deleteTitle: 'Delete your data',
    delete:
      'Open Account and choose “Delete my account”. Your account, sessions, known terms, saved cards and counters are deleted at once. Hashed guest counters expire after 48 hours. Audit log entries about you are deleted after one month. Cloudflare’s request logs expire on their own after a few days. Backups (our database provider’s backup history and the encrypted copy stored with GitHub) are kept for up to 30 days, so deleted data can remain in them for that time before it is gone for good.',
  },
  practice: {
    /** The three answer buttons and the captions under them (FR-L27a, D-030). */
    know: 'I know',
    dontKnow: 'I don’t know',
    knowCaption: 'Never show again',
    againCaption: 'Show in future',
    dontKnowCaption: 'Show in next round',
    /** Their accessible names: exactly the visible label + caption (axe label-content-name-mismatch). */
    knowName: 'I know Never show again',
    againName: 'I know Show in future',
    dontKnowName: 'I don’t know Show in next round',
    /** The green button is shown to guests, but locked: only a signed-in Know is kept (D-042). */
    signInToEnable: 'Sign-in to enable',
    knowNameGuest: 'I know Never show again (sign-in to enable)',
    /** Over the locked green button for 1.5 seconds when tapped (D-043): the link, then the rest. */
    lockedTipBefore: '',
    lockedTipLink: 'Sign-in',
    lockedTip: 'required',
    hints: 'Hints',
    flip: 'Flip',
    flipTitle: 'Flip the card (F or Space)',
    next: 'Next',
    continue: 'Continue',
    back: 'Back',
    backToCard: 'Back to the last card',
    /** The UI says "round"; the code keeps "round" (D-067). */
    progress: (round: number, card: number, size: number, known: number) =>
      `Round ${round} · Card ${card}/${size} · ${known} known`,
    roundBreak: (round: number, left: number) =>
      `Round ${round} · ${left} ${left === 1 ? 'card' : 'cards'} left`,
    /** Under the heading on the break between rounds (D-067). */
    roundRecap: (knew: number, total: number, left: number) =>
      `You knew ${knew} of ${total} — ${left} to go.`,
    /** Under each dot of the round path on the break (D-177). */
    roundDot: (round: number) => `Round ${round}`,
    /** Under Continue on the break (D-067). */
    continueCaption: 'to next round',
    /** Said once to screen readers when the countdown starts (D-067). */
    continuingIn: (seconds: number) => `Continuing in ${seconds} seconds`,
    /** Said once to screen readers when Next starts counting down (D-069). */
    nextIn: (seconds: number) => `Next card in ${seconds} seconds`,
    /** On the first card, over its top edge, when fewer cards came than asked for (FR-L8). */
    insufficient: (n: number, topic: string) =>
      `Only ${n} new ${n === 1 ? 'card' : 'cards'} in ${topic}`,
    /** Sent at the end of a practice: saves that couldn't be kept (FR-L82–83). */
    savedLimit: (limit: number) => `Some cards weren’t saved: you can save up to ${limit} cards.`,
    savedPaused: 'Some cards weren’t saved: saving cards is paused for now.',
    savedDailyCap: 'Some cards weren’t saved: you’ve reached today’s limit of save changes.',
    homeConfirmTitle: 'Back to Home?',
    homeConfirmBody: 'This will stop the practice. Are you sure?',
    yes: 'Yes',
    no: 'No',
    shortcutsTitle: 'Keyboard shortcuts',
    shortcuts: [
      ['K', '{know}'],
      ['A', '{again} show in future'],
      ['D', '{dontKnow}'],
      ['H', 'Hints'],
      ['F / Space', 'Flip'],
      ['←', 'Back'],
      ['→', 'Next'],
      ['Enter', 'Next / Continue'],
      ['Esc', 'Home'],
      ['S', 'Save the card'],
      ['L', 'Listen (English)'],
    ] as const,
  },
  card: {
    /*
     * The card's own labels (Translation, Gloss, Literally, Synonyms, …) are in the card's languages,
     * not the UI's: each language keeps them in the database (D-229; card-labels.tsx).
     */
    hints: 'Hints',
    multipleMeanings: 'Multiple meanings',
    /** The bookmark (FR-L80–83). */
    /** The speaker on English text on the front or back (D-184). */
    listen: 'Listen',
    /** Its name inside a text that shows its icon (ButtonText, D-245). */
    bookmark: 'the bookmark',
    saveCard: 'Save this card',
    /** Admins only (D-281): ✎ on the card. */
    fixCard: 'Fix this card',
    unsaveCard: 'Remove from saved cards',
    saveSignIn: 'Sign-in required',
    savePaused: 'Saving cards is paused for now',
    saveLimit: (limit: number) => `You can save up to ${limit} cards`,
    showingFront: 'Showing front',
    showingBack: 'Showing back',
    hintsShown: 'Hints shown',
    hintsHidden: 'Hints hidden',
    /** The live cover over the hints on the card front (D-047). */
    hideHints: 'Hide hints',
    tapForHints: 'Tap to see hints',
    /** What was clicked, on a card reached with Back (D-049). The orange one adds its caption for
        screen readers only: the two Knows look alike without their colour. */
    answeredKnow: 'Clicked: I know',
    answeredKnowAgain: 'Clicked: I know (show in future)',
    answeredDontKnow: 'Clicked: I don’t know',
    /** The same in parts, for the chip: phones have no room for "Clicked:" (D-253). Both Knows read
        the same; the orange one's caption stays for screen readers. */
    answeredPrefix: 'Clicked: ',
    answeredKnowShort: 'I know',
    answeredDontKnowShort: 'I don’t know',
    answeredKnowAgainExtra: ' (show in future)',
    /** Announced when Back lands on a card (screen readers). */
    backTo: (card: number, size: number, answer: string | null) =>
      `Card ${card} of ${size}${answer ? `. ${answer}` : ''}`,
  },
  summary: {
    title: 'Practice completed',
    cards: 'Cards',
    rounds: 'Rounds',
    alreadyKnew: 'Already knew',
    learnedHere: 'Learned here',
    /** The summary's term lists (D-178). */
    showTerms: (label: string, count: number) => `${label}: ${count}. Show the terms`,
    tapForMeaning: 'Tap a term to see its meaning.',
    learnedInRound: (round: number) => `Round ${round}`,
    close: 'Close',
    newPractice: 'New practice',
    nothingLeft: 'No new cards left for these choices. Go Home to pick others.',
    home: 'Home',
    guestNote: 'Sign-in to skip terms that no longer need to repeat',
    soundOn: 'Sound on',
    soundOff: 'Sound off',
  },
  licenses: {
    loading: 'Loading…',
    loadFailed: 'Couldn’t load the licenses.',
    retry: 'Try again',
  },
  notFound: { title: 'Page not found', back: 'Back to the start' },
} as const;

/** The shape both languages share: the English object with its literal strings widened. */
export type Strings = Widen<typeof en>;

type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Widen<R>
    : { readonly [K in keyof T]: Widen<T[K]> };
