/**
 * UI strings of the admin area (PRD §9.8). A separate module from `strings.ts` so they ship only
 * in the lazy-loaded admin bundle, never to learners.
 */
export const adminStrings = {
  title: 'Admin',
  nav: {
    /** On a page opened by a link on another page: the way back to it (D-157). */
    backTo: (page: string) => `Back to ${page}`,
    dashboard: 'Dashboard',
    terms: 'Terms',
    meanings: 'Meanings',
    trash: 'Trash',
    quickTerms: 'Quick terms',
    topics: 'Topics',
    languages: 'Languages',
    users: 'Users',
    learners: 'Learners',
    settings: 'Settings',
    usage: 'Usage',
    storage: 'Storage',
    performance: 'Performance',
    backups: 'Backups',
    logs: 'Logs',
    secrets: 'Secrets',
    /** The menu's section labels. */
    groups: { content: 'Content', people: 'People', system: 'System' },
    /** After Usage, Storage, Backups or Secrets when they need attention (the dot’s words, for screen readers). */
    attention: { warn: 'needs a look', danger: 'urgent' },
    audit: 'Audit log',
    import: 'Import',
    /** Swagger, opened in a new tab (PRD §12.4). */
    docs: 'API docs',
    backToApp: 'Back to FlipGloss',
    /** The top bar's house, back to the app, on every page (D-276); its name and tooltip. */
    home: 'Home',
    /** The phone menu button's name; the button shows three lines (D-276). */
    menu: 'Admin menu',
  },
  common: {
    save: 'Save',
    /** Puts the fields back to the saved values (D-120). */
    discard: 'Discard',
    saving: 'Saving…',
    saved: 'Saved',
    cancel: 'Cancel',
    edit: 'Edit',
    delete: 'Delete',
    loading: 'Loading…',
    loadMore: 'Load more',
    loadFailed: 'Couldn’t load this page.',
    /** The free plan's daily database limit is used up (D-304); the time is this device's. */
    dailyLimit: (time: string) =>
      `Today’s database limit is used up: this page works again at ${time}.`,
    /** Over every admin page while a query on it met the limit (D-304). */
    dailyLimitBanner: (kind: 'reads' | 'writes', time: string) =>
      `The free plan’s daily database ${kind === 'reads' ? 'reads' : 'writes'} are used up, so the app is unavailable to everyone, learners too, until ${time} (00:00 UTC). Nothing is lost, and it starts again by itself.`,
    retry: 'Try again',
    all: 'All',
    yes: 'Yes',
    no: 'No',
    active: 'Active',
    inactive: 'Inactive',
    search: 'Search',
    previous: 'Previous',
    next: 'Next',
    page: (page: number, pages: number) => `Page ${page} of ${pages}`,
    genericError: 'Something went wrong. Please try again.',
    accessExpired: 'Your admin access expired. Reloading…',
  },
  denied: {
    title: 'Admins only',
    body: 'This area is only for FlipGloss admins.',
  },
  /** "What is this?" tips (D-195). */
  info: {
    whatIs: (label: string) => `What is this? ${label}`,
  },
  dashboard: {
    /** The hourly maintenance line (FR-A2): "Hourly maintenance: OK · last run 12 min ago". */
    hourlyJob: 'Hourly maintenance',
    hourlyJobInfo:
      'Runs every hour: empties the Trash, deletes expired counters, sign-in sessions and old audit entries (as the privacy page promises), finishes any unfinished card data, and saves the day’s numbers for Usage and Learners.',
    lastRun: (ago: string) => `last run ${ago}`,
    neverRun: 'not run yet',
    /** Just deployed: the first run comes at the next full hour, so this isn't an alarm yet. */
    waitingFirstRun: 'waiting for its first run (on the hour)',
    /** The steps' names when one failed. */
    steps: {
      usage: 'Usage numbers',
      learners: 'Learner numbers',
      storage: 'Storage measurement',
      cleanup: 'clean-up',
    } as Record<string, string | undefined>,
    minutesAgo: (n: number) => (n < 1 ? 'just now' : `${n} min ago`),
    hoursAgo: (n: number) => `${n} h ago`,
    failedSteps: (steps: string) => `failed: ${steps}`,
    title: 'Dashboard',
    deployed: 'deployed',
    liveVersion: 'Live version',
    otherVersion: (page: string, live: string) => `This page is v${page}, but v${live} is live.`,
    refresh: 'Refresh',
    terms: 'Terms',
    notCards: 'Not cards (Card: No)',
    awaitingApproval: 'Awaiting approval',
    multipleMeanings: 'Multiple meanings',
    sampleSet: 'In the Sample set',
    sampleByDirection: 'What guests can play (Sample set)',
    sampleByDirectionHelp:
      'Sample-set cards playable in each direction. Guests get 5 cards a practice.',
    users: 'Users',
    admins: 'Admins',
    trash: 'In Trash',
    limitEvents: 'Limit events (24 h)',
    byLanguage: 'Terms by language',
    byLanguageInfo: 'Terms per language, translations included (Trash not counted).',
    /** "Unused data" (D-301): what can never reach a learner. */
    unused: {
      title: 'Unused data',
      help: 'Data that never reaches a learner: fill it in or remove it. Trash not counted.',
      cardsNotDealt: 'Cards that can’t be dealt',
      otherNoCard: 'Other terms on no card',
      unusedMeaning: 'Terms with an unused meaning',
      emptyTopics: 'Topics with no terms',
      info: {
        cardsNotDealt:
          'Card: Yes, but nothing to show on the back in any language (no translation, no gloss), so no practice deals it. Opens the Terms list with them.',
        otherNoCard:
          'Card: No, and on no other term’s card either: no translation and no gloss. Opens the Terms list with them.',
        unusedMeaning:
          'Terms that are on a card but have a meaning that shows on none of their cards: no gloss and no term in another language. Opens the Terms list with them.',
        emptyTopics: 'Topics no term uses ("Other" isn’t counted). Opens Topics.',
      },
    },
    /** The boxes' tips. */
    info: {
      terms:
        'Every term in every language, translations included (Trash not counted). Opens the Terms list.',
      notCards:
        'Terms set to Card: No: never shown as a card of their own; usually translations of a card.',
      awaitingApproval: 'Terms added by an agent and not yet approved by an admin.',
      multipleMeanings: 'Terms with more than one meaning; each meaning has its own card back.',
      sampleSet:
        'Terms in the Sample set: what guests practise without signing in. Opens the Terms list.',
      users: 'All accounts, admins included. Opens Users.',
      admins: 'Accounts with the admin role.',
      trash:
        'Deleted terms. They stay 1 day, then the hourly maintenance removes them for good. Opens Trash.',
      limitEvents:
        'How many times a learner or guest reached a usage limit in the last 24 hours. Opens the Audit log.',
      usageRow:
        'How close the app is to Cloudflare’s limits; names the meter nearest its limit. Opens Usage.',
      backupsRow:
        'Whether the daily backups and the monthly restore test are up to date. Opens Backups.',
      storageRow:
        'How full the database and the GitHub repositories are against their limits; names the one nearest its limit. Opens Storage.',
      secretsRow:
        'Whether every secret is set and how long until the next Cloudflare token expires. Opens Secrets.',
    },
  },
  /** The Usage page and the Dashboard's usage row (PRD §7.10, D-189). */
  usage: {
    title: 'Usage',
    status: { ok: 'OK', warn: 'Watch', danger: 'Urgent' },
    plan: (name: string) => `Plan: ${name}`,
    updated: (time: string) => `updated ${time}`,
    notConnected:
      'Not connected: only the database size is measured. Set CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN (README).',
    liveError: 'Cloudflare couldn’t be read just now: the stored numbers are shown.',
    extraCost: (amount: string) => `Estimated extra cost this month: ${amount}`,
    /** Under the meters: where the limits come from. */
    limitsSource: (date: string) => `Limits as published by Cloudflare, checked ${date}:`,
    limitsLink: { workers: 'Workers', d1: 'D1' },
    /** Under the Database rows read card (D-220). */
    rowsInPerformance: 'See what reads them in Performance',
    /** Under the Server errors card (D-216). */
    errorsInLogs: 'See the errors in Logs',
    /** Under the Database size card (D-294). */
    sizeInStorage: 'See what takes the space in Storage',
    /** The Dashboard row: "Usage: OK · highest: API requests 41% today". */
    row: (status: string, summary: string) => `Usage: ${status} · ${summary}`,
    highest: (summary: string) => `highest: ${summary}`,
    names: {
      requests: 'API requests',
      rowsRead: 'Database rows read',
      rowsWritten: 'Database rows written',
      dbSize: 'Database size',
      cpu: 'Requests stopped for CPU',
      dbTime: 'Database response',
      errors: 'Server errors',
    },
    period: { day: 'today', month: 'this month', week: 'last 7 days', now: '' },
    /** The limit's time frame, after the limit: "/ 100,000 per day". */
    per: { day: 'per day', month: 'per month' } as Record<string, string | undefined>,
    pace: {
      day: (p: string) => `on pace for ${p} today`,
      month: (p: string) => `on pace for ${p} this month`,
    },
    to80: (days: string) => `80% in about ${days}`,
    to80OverAYear: '80% in over a year',
    days: (n: number) => (n === 1 ? '1 day' : `${n} days`),
    peak: (p: string, day: string) => `busiest day: ${p} (${day})`,
    cost: (amount: string) => `about ${amount} extra`,
    cpuDetail: (p50: string, p99: string, limit: string) =>
      `typical ${p50} · slowest 1% ${p99} · limit ${limit} per request`,
    dbTimeDetail: (typical: string) => `slowest 5% · typical ${typical}`,
    /** The errors meter: what a typical day has, and where today's came from. */
    errorsDetail: (typical: string, app: string, cloudflare: string) =>
      `typical day ${typical} · app ${app} · Cloudflare ${cloudflare}`,
    chart: (name: string) => `${name}, last 30 days`,
    /** The requests and errors meters' split (D-215). */
    split: { guest: 'Guests', registered: 'Registered', other: 'Other' },
    notSplit: 'not split',
    /** Each meter's tip (D-195). */
    info: {
      requests:
        'Calls to the app’s server (static files like pages and images don’t count). Cloudflare limits them per day on Free, per month on Paid. Other: admin screens, the hourly job and health checks.',
      rowsRead:
        'Database rows read. Most come from starting practices, the home page and admin lists.',
      rowsWritten: 'Database rows written: known marks, saved cards, counters and admin edits.',
      dbSize: 'How much space the database takes, against Cloudflare’s limit for one database.',
      cpu: 'Requests Cloudflare stopped for using too much processing time. Even one is worth a look.',
      dbTime:
        'How long the slowest 5% of database queries take today, judged against their usual time.',
      errors:
        'Requests that failed today: the app’s own errors plus failures inside Cloudflare, judged against a typical day. Other: admin screens and Cloudflare’s failures.',
    },
    noData: 'no data',
  },
  /** The Learners page (PRD §7.11, D-190): counts only. */
  learners: {
    title: 'Learners',
    names: {
      active: 'Active learners',
      signups: 'New sign-ups',
      practices: 'Practices · signed-in',
      cards: 'Cards served · signed-in',
      guestPractices: 'Practices · guests',
      known: 'Known marks',
      signinFailures: 'Failed sign-ins',
      botcheckFailures: 'Failed bot checks · guests',
    },
    today: 'today',
    week: (n: string) => `${n} last 7 days`,
    month: (n: string) => `${n} last 30 days`,
    registered: (n: string) => `${n} registered`,
    mostKnown: 'Known by the most learners',
    fewestKnown: 'Known by the fewest',
    /** Why a new card isn't in the list (FR-A87). */
    fewestScope: 'cards 30+ days old',
    counted: (day: string) => `counted ${day}`,
    none: 'Nothing yet',
    learnersCount: (n: number) => `${n} ${n === 1 ? 'learner' : 'learners'}`,
  },
  /** The Backups page (PRD §7.12): what is backed up, when, how big; counts only. */
  backups: {
    title: 'Backups',
    notConfigured:
      'Not set up: BACKUP_REPORT_SECRET isn’t set, so the backup workflow can’t report (README).',
    content: 'Content',
    contentScope: (days: number) =>
      `terms, meanings, glosses, hints, synonyms, topics, languages, settings · kept ${days} days`,
    full: 'Learner data',
    fullScope: (days: number) => `everything, encrypted · kept ${days} days`,
    restoreTest: 'Restore test',
    restoreTestScope: 'latest content loaded into an empty database · monthly',
    timeTravel: 'Cloudflare restore points',
    timeTravelScope: (days: number) => `any minute in the last ${days} days`,
    /** Each card's tip (D-195). */
    info: {
      content: (days: number) =>
        `Your terms, meanings, glosses, hints, synonyms, topics, languages and settings (no personal data), saved daily with the private content repository’s backup runs. Each copy is kept ${days} days, so a term deleted by mistake can be found again within that time.`,
      full: (days: number) =>
        `Everything, learner accounts and known words included, encrypted with your key and kept ${days} days. Only your key can open it.`,
      restoreTest:
        'Once a month the latest content backup is loaded into an empty database and checked table by table, to prove it can really be restored.',
      timeTravel:
        'Cloudflare’s own history of the database: it can be rolled back to any minute in this window, learner data included.',
    },
    last: (when: string) => `Last: ${when}`,
    lastSuccess: (when: string) => `last success ${when}`,
    never: 'Never',
    failed: 'failed',
    oldest: (when: string) => `back to ${when}`,
    timeTravelUnknown: 'not checked (needs the analytics token with D1: Read)',
    timeTravelError: 'Cloudflare didn’t confirm it',
    changes: (added: number, edited: number, deleted: number) =>
      `+${added} · ${edited} edited · ${deleted} deleted`,
    noChange: 'no change',
    tables: {
      terms: 'Terms',
      meanings: 'Meanings',
      topics: 'Topics',
      languages: 'Languages',
    } as Record<string, string | undefined>,
    /** The live count differs from the last snapshot (edits since). */
    liveNow: (n: string) => `now ${n}`,
    commit: 'commit',
    run: 'run',
    /** A backup's runs while its copies are kept: "Content · last 90 days". */
    history: (backup: string, days: number) => `${backup} · last ${days} days`,
    showAll: (n: number) => `Show all ${n}`,
    showFewer: 'Show fewer',
    /** The Dashboard row: "Backups: OK · content 07/12/2026 03:17". */
    rowContent: (when: string) => `content ${when}`,
    rowNever: 'content never backed up',
  },
  /** System → Storage (D-294): the database by type and the GitHub repositories, against limits. */
  storage: {
    title: 'Storage',
    measure: 'Measure now',
    measuring: 'Measuring…',
    /** Beside the disabled button: measuring reads every row, so at most once in 10 minutes. */
    measureAgain: (time: string) => `again from ${time}`,
    database: 'Database',
    databaseScope: 'Cloudflare D1',
    measured: (when: string) => `measured ${when}`,
    notMeasured: 'not measured yet: the hourly job measures once a day',
    /** "/ 500 MB", "/ 1 GB recommended". */
    of: (limit: string) => `/ ${limit}`,
    recommended: 'recommended',
    /** "+12 KB since 18/11". */
    since: (change: string, day: string) => `${change} since ${day}`,
    noChange: 'no change',
    groups: {
      vocabulary: 'Vocabulary',
      derived: 'Cards and search',
      learners: 'Learners',
      admin: 'Admin records',
      housekeeping: 'Housekeeping',
      other: 'Other',
      overhead: 'Free space and overhead',
    },
    /** What each type holds, under its name. */
    groupScope: {
      vocabulary: 'terms, meanings, glosses, topics, languages',
      derived: 'cards, gaps, practice pool, search words · rebuilt from the vocabulary',
      learners: 'accounts, sign-ins, known words, saved cards, statistics',
      admin: 'audit log, backup and storage reports',
      housekeeping: 'usage counters, settings, the hourly job',
      other: 'tables without a type yet',
      overhead: 'empty pages and page headers in the database file',
    },
    type: 'Type',
    size: 'Size',
    share: 'Share',
    rows: 'Rows',
    change30: 'Last 30 days',
    table: 'Table',
    /** The disclosure of a type's tables. */
    showTables: (group: string) => `${group}: show its tables`,
    composition: 'The database by type',
    estimate:
      'Sizes by type are estimates from each table’s data and indexes; the total is Cloudflare’s.',
    github: 'GitHub',
    visibility: { public: 'public', private: 'private' },
    githubNever: 'GitHub not reported yet: the daily backup workflow sends its sizes.',
    githubStale: (when: string) =>
      `GitHub last reported ${when}: the daily backup workflow may have stopped.`,
    filesNow: 'Files now',
    folders: { '.': 'top-level files', _more: 'other folders' } as Record<
      string,
      string | undefined
    >,
    history: 'Older versions',
    largestFile: 'Largest file',
    artifacts: 'Workflow artifacts',
    artifactsNoLimit: 'no limit for a public repository',
    artifactKinds: {
      'content-backup': 'Content backups',
      'full-backup': 'Learner data backups',
      'playwright-report': 'Test reports',
      'web-dist': 'Web builds',
    } as Record<string, string | undefined>,
    cache: 'Caches',
    unmeasured: 'Not measured',
    unmeasuredScope: 'Cloudflare reports no size for these; it keeps them for a set time.',
    events: (kept: string) => `Event counts (Analytics Engine) · kept ${kept}`,
    logs: (kept: string) => `Worker logs · kept ${kept}`,
    limitsSource: (date: string) => `Limits as published, checked ${date}:`,
    limitsLink: {
      githubRepo: 'GitHub repositories',
      githubActions: 'GitHub Actions',
      cloudflareLogs: 'Workers Logs',
      cloudflareEvents: 'Analytics Engine',
    },
    info: {
      database:
        'The app’s database and what fills it, by type, against Cloudflare’s limit for one database. Each type opens to its tables.',
      repo: 'This repository’s size with its history, the files it holds now, the workflow artifacts kept (backups, test reports) and the caches, each against GitHub’s limit.',
    },
    /** The Dashboard row's figure nearest its limit: "Database 0.4%", "MyVocab-Content artifacts 92%". */
    names: {
      database: 'Database',
      repo: (repo: string) => repo,
      artifacts: (repo: string) => `${repo} artifacts`,
      largestFile: (repo: string) => `${repo} largest file`,
      cache: (repo: string) => `${repo} caches`,
    },
    rowNever: 'not measured yet',
  },
  /** System → Performance (D-218, D-220). */
  performance: {
    title: 'Performance',
    notConnected: 'Not connected: set CF_ACCOUNT_ID and CF_ANALYTICS_TOKEN (README).',
    range: 'Period',
    ranges: { today: 'Today', '7d': 'Last 7 days' },
    partial: 'Part of this couldn’t be read from Cloudflare just now.',
    none: 'None.',
    noRoutes: 'No calls counted yet.',
    queries: 'Costliest database statements',
    queriesInfo:
      'The SQL statements that read the most rows, from Cloudflare’s own statistics. Rows read is the database’s tightest free limit, so this shows what to make cheaper first.',
    statement: 'Statement',
    calls: 'Calls',
    rowsRead: 'Rows read',
    share: 'Share',
    rowsWritten: 'Rows written',
    dbTime: 'DB time',
    routes: 'API calls by route',
    routesInfo:
      'Every API call, by the route that answered it, with the typical (median) and slowest (95th percentile) time to answer.',
    route: 'Route',
    typical: 'Typical',
    slowest: 'Slowest',
    burst: 'Burst limits hit',
    burstInfo:
      'Requests refused by a per-minute limit. Daily limits are on the Dashboard. Learners hitting these often means a limit is too tight.',
    rule: 'Limit',
    guests: 'Guests',
    registered: 'Registered',
    other: 'Other',
    rules: {
      practices: 'Practices',
      counts: 'Card counts',
      auth: 'Sign-in',
      import: 'Import',
      admin: 'Admin',
      me: 'Account',
    },
  },
  /**
   * System → Secrets (D-223): each token, secret and key, why it exists, how to renew it, what
   * renewing does and what happens if it expires. Values are never shown.
   */
  secrets: {
    title: 'Secrets',
    kinds: { token: 'Token', secret: 'Secret', key: 'Key' },
    head: {
      kind: 'Kind',
      variable: 'Variable',
      name: 'Name',
      why: 'Why it exists',
      how: 'How to renew',
      effect: 'Effect of renewing',
      ifExpires: 'If it expires',
      status: 'Status',
      renew: 'Renew',
    },
    /** The Status column. */
    expiresOn: (date: string, days: number) =>
      days > 0 ? `Expires ${date} · in ${days} day${days === 1 ? '' : 's'}` : `Expired ${date}`,
    noEndDate: 'No end date',
    inactive: 'Expired or disabled',
    missing: 'Missing',
    set: 'Set',
    inGitHub: 'In GitHub',
    checked: (when: string) => `checked ${when}`,
    unknown: {
      analyticsToken: 'Couldn’t be checked just now',
      deployToken: 'Shows after the next deploy',
      backupReadToken: 'Shows after the next backup',
      backupExportToken: 'Shows after the next backup',
    } as Record<string, string>,
    doesntExpire: 'Doesn’t expire. Renew only if it leaked.',
    /** The Renew column. */
    open: (place: string) => `Open ${place}`,
    places: {
      cloudflare: 'Cloudflare',
      google: 'Google',
      turnstile: 'Turnstile',
      github: 'GitHub',
    },
    generate: 'Generate',
    generated: 'New value (copy it now; it isn’t kept)',
    copy: 'Copy',
    copied: 'Copied',
    /** Links inside the steps. */
    links: {
      worker: 'Worker settings',
      appEnv: 'GitHub environments',
      contentSecrets: 'Content repository secrets',
      contentEnv: 'Content repository environments',
      backupsRun: 'Run Backups',
    },
    row: (status: string, summary: string) => `Secrets: ${status} · ${summary}`,
    rowNext: (name: string, days: number) =>
      days > 0 ? `${name} expires in ${days} day${days === 1 ? '' : 's'}` : `${name} has expired`,
    rowMissing: (name: string) => `${name} is missing`,
    rowAllSet: 'all set',
    /** Settings that look like secrets but aren't. */
    notSecrets:
      'Not secrets, so not listed: TURNSTILE_SITE_KEY, GOOGLE_CLIENT_ID, CF_ACCESS_AUD, CF_ACCESS_TEAM_DOMAIN, the account and database ids. The workflows use no personal GitHub token: GitHub gives each run its own.',
    items: {
      analyticsToken: {
        name: 'Analytics token',
        why: 'Lets the admin read Usage, Performance, Logs and the restore points from Cloudflare.',
        how: [
          ['Cloudflare → My Profile → API Tokens → this token → ⋯ → Edit.'],
          ['Under TTL, set the end date about a year ahead → Continue to summary → Update token.'],
          ['The value stays the same: nothing to paste. Open this page again to see the new date.'],
          [
            'If it leaked: Roll it instead, and paste the new value into CF_ANALYTICS_TOKEN.',
            'worker',
          ],
        ],
        effect: 'None: the value stays the same.',
        ifExpires:
          'Usage, Performance and Logs say “Not connected” and the hourly usage snapshot stops. Learners aren’t affected.',
      },
      deployToken: {
        name: 'Deploy token',
        why: 'Lets GitHub apply database changes and deploy the app after a push.',
        how: [
          ['Cloudflare → My Profile → API Tokens → this token → ⋯ → Edit.'],
          ['Under TTL, set the end date about a year ahead → Continue to summary → Update token.'],
          ['The value stays the same. The new date shows here after the next deploy.'],
          [
            'If it leaked: Roll it instead, and paste the new value into the production environment’s CLOUDFLARE_API_TOKEN.',
            'appEnv',
          ],
        ],
        effect: 'None: the value stays the same.',
        ifExpires:
          'Pushes stop deploying: the site stays on its last version. Learners aren’t affected.',
      },
      backupReadToken: {
        name: 'Backup read token',
        why: 'Lets the daily backup read the content (no personal data) from the database.',
        how: [
          ['Cloudflare → My Profile → API Tokens → this token → ⋯ → Edit.'],
          ['Under TTL, set the end date about a year ahead → Continue to summary → Update token.'],
          [
            'The value stays the same. The new date shows here after the next backup (daily, or run it now).',
            'backupsRun',
          ],
          [
            'If it leaked: Roll it instead, and paste the new value into CLOUDFLARE_D1_READ_TOKEN.',
            'contentSecrets',
          ],
        ],
        effect: 'None: the value stays the same.',
        ifExpires: 'The daily content backup fails and Backups turns red.',
      },
      backupExportToken: {
        name: 'Backup export token',
        why: 'Lets the daily backup export everything, learner data included, to encrypt it. It can change the database, so it lives only in a protected environment.',
        how: [
          ['Cloudflare → My Profile → API Tokens → this token → ⋯ → Edit.'],
          ['Under TTL, set the end date about a year ahead → Continue to summary → Update token.'],
          [
            'The value stays the same. The new date shows here after the next backup (daily, or run it now).',
            'backupsRun',
          ],
          [
            'If it leaked: Roll it instead, and paste the new value into the backups environment’s CLOUDFLARE_D1_EXPORT_TOKEN.',
            'contentEnv',
          ],
        ],
        effect: 'None: the value stays the same.',
        ifExpires:
          'The encrypted full backup fails and Backups turns red. After 30 days no full backup is left to restore from.',
      },
      authSecret: {
        name: 'Sign-in secret',
        why: 'Signs the sign-in sessions, so they can’t be forged.',
        how: [
          ['Generate a new value.'],
          ['Paste it into BETTER_AUTH_SECRET (Variables and Secrets → Edit → Deploy).', 'worker'],
        ],
        effect: 'Everyone is signed out and signs in again.',
      },
      practiceSecret: {
        name: 'Practice secret',
        why: 'Signs each practice, so its results (known terms, saved cards) can’t be forged.',
        how: [
          ['Generate a new value.'],
          [
            'Paste it into PRACTICE_TOKEN_SECRET (Variables and Secrets → Edit → Deploy).',
            'worker',
          ],
        ],
        effect:
          'A practice open at that moment can’t save its results; the learner starts a new one.',
      },
      guestSecret: {
        name: 'Guest-count secret',
        why: 'Turns a guest’s IP address into a code, so the daily practice limit is counted without keeping the IP.',
        how: [
          ['Generate a new value.'],
          ['Paste it into USAGE_HASH_SECRET (Variables and Secrets → Edit → Deploy).', 'worker'],
        ],
        effect: 'Today’s guest counts start over: guests can practise their daily amount again.',
      },
      reportSecret: {
        name: 'Backup report secret',
        why: 'Signs the backup jobs’ reports to the Backups page, so no one else can send one.',
        how: [
          ['Generate a new value.'],
          ['Paste it into BACKUP_REPORT_SECRET (Variables and Secrets → Edit → Deploy).', 'worker'],
          [
            'Paste the same value into the content repository’s BACKUP_REPORT_SECRET.',
            'contentSecrets',
          ],
          ['Run Backups by hand: Backups turns green.', 'backupsRun'],
        ],
        effect: 'Reports sent between the two pastes are refused; nothing else.',
      },
      googleSecret: {
        name: 'Google client secret',
        why: 'Lets the app finish “Sign in with Google”.',
        how: [
          ['Google Cloud → APIs & Services → Credentials → the OAuth client → Add secret.'],
          ['Paste it into GOOGLE_CLIENT_SECRET (Variables and Secrets → Edit → Deploy).', 'worker'],
          ['Sign in with Google once to check, then disable and delete the old secret in Google.'],
        ],
        effect: 'None: nobody is signed out.',
      },
      turnstileSecret: {
        name: 'Bot-check secret key',
        why: 'Checks Cloudflare’s invisible bot test (Turnstile) when a guest starts a practice.',
        how: [
          ['Cloudflare → Turnstile → this widget → Settings → Rotate secret key.'],
          ['Paste it into TURNSTILE_SECRET_KEY (Variables and Secrets → Edit → Deploy).', 'worker'],
        ],
        effect:
          'Guests can’t start a practice until the new value is in the Worker: paste it right away.',
      },
      backupKey: {
        name: 'Backup encryption key',
        why: 'Encrypts the full backups. Only its public half is in GitHub; the private half is kept offline by the owner.',
        how: [
          [
            'Only if the private half is lost or exposed: make a new pair with age-keygen -pq=false and keep it offline.',
          ],
          ['Put the new public half (age1…) into BACKUP_AGE_RECIPIENT.', 'contentSecrets'],
          ['Keep the old private half 30 days: the older backups still need it.'],
        ],
        effect:
          'New backups need the new private half; older ones the old one, until they age out (30 days).',
      },
    },
  },
  logs: {
    title: 'Logs',
    notConfigured:
      'Not set up: needs the analytics token with Workers Observability: Read (README, owner setup step 15).',
    range: 'Period',
    ranges: { '1h': 'Last hour', '24h': 'Last 24 hours', '3d': 'Last 3 days' },
    show: 'Show',
    problems: 'Problems only',
    all: 'Everything',
    ray: 'cf-ray',
    rayHint: 'e.g. 8f3a1b2c4d5e6f70-TLV',
    rayInvalid: 'A cf-ray is 16 letters and digits, optionally followed by -ABC.',
    clearRay: 'Clear',
    time: 'Time',
    request: 'Request',
    status: 'Status',
    detail: 'Detail',
    cron: 'hourly job',
    empty: 'Nothing in this period.',
    emptyRay: 'No lines for this cf-ray in the last 3 days.',
    truncated: (n: number) =>
      `Showing the newest ${n}. Choose a shorter period or search a cf-ray.`,
    /** A ray in a row: show only that request's lines. */
    filterRay: 'Show only this request',
    refresh: 'Refresh',
    updated: (time: string) => `updated ${time}`,
  },
  /** The copyable ids (UUIDs) shown small and grey (PRD §7). */
  id: {
    copy: (id: string) => `Copy id ${id}`,
    copied: 'Id copied',
  },
  terms: {
    title: 'Terms',
    newTerm: 'New term',
    refresh: 'Refresh',
    count: (n: number) => `${n} ${n === 1 ? 'term' : 'terms'}`,
    searchPlaceholder: 'Text, translation or ID',
    language: 'Language',
    topic: 'Topic',
    card: 'Card',
    cardYes: 'Card: Yes',
    cardNo: 'Card: No',
    awaiting: 'Awaiting approval',
    awaitingBadge: 'Awaiting',
    sampleSet: 'Sample set',
    inSampleSet: 'Included',
    notInSampleSet: 'Not included',
    sampleBadge: 'Sample',
    multipleMeanings: 'Multiple meanings',
    sort: 'Sort',
    sortUpdated: 'Recently updated',
    sortText: 'A → Z',
    sortCreated: 'Recently created',
    sortSaved: 'Most saved',
    gaps: 'Gaps',
    gapNone: 'Any',
    gapMeanings: 'No meanings',
    gapNotPlayable: (lang: string) => `Not playable into ${lang}`,
    gapOnNoCard: 'On no card',
    gapUnusedMeaning: 'Has an unused meaning',
    translations: (lang: string, n: number) => `${lang} ${n}`,
    glosses: 'Glosses',
    hints: (n: number) => `${n} ${n === 1 ? 'hint' : 'hints'}`,
    savedBy: (n: number) => `Saved by ${n}`,
    empty: 'No terms match.',
    any: 'Any',
    /** Bulk topics (FR-A10a). */
    select: (text: string) => `Select ${text}`,
    selectPage: 'Select the terms on this page',
    selected: (n: number) => `${n} selected`,
    selectAll: (n: number) => `Select all ${n} matching`,
    selectingAll: 'Selecting…',
    clearSelection: 'Clear selection',
    bulkTopic: 'Topic',
    bulkAdd: 'Add to topic',
    bulkRemove: 'Remove from topic',
    bulkWorking: (done: number, total: number) => `Working… ${done} of ${total}`,
    bulkResult: (changed: number, unchanged: number, skipped: number) =>
      `${changed} changed, ${unchanged} already so` +
      (skipped > 0 ? `, ${skipped} skipped (a topic that can’t be combined)` : ''),
  },
  editor: {
    newTitle: 'New term',
    language: 'Language',
    languageFixed: 'The language is fixed after creation. To change it, create a new term.',
    text: 'Text (front of the card)',
    card: 'Card',
    cardHelp: 'Card: Yes plays it in practices. Terms created as translations start as No.',
    inSampleSet: 'Include in Sample set',
    inSampleSetHelp: 'Guests play only Sample-set cards.',
    topics: 'Topics',
    create: 'Create',
    createAnother: 'Create and add another',
    createOpen: 'Create and open the editor',
    creating: 'Creating…',
    created: (text: string) => `“${text}” created`,
    saved: 'Changes saved',
    awaiting: 'Added by an agent: awaiting your approval. It isn’t played until approved.',
    approve: 'Approve',
    approved: 'Approved',
    firstMeaning: 'First meaning',
    meanings: 'Meanings',
    meaning: (n: number) => `Meaning ${n}`,
    addMeaning: 'Add a meaning',
    /** A new meaning is a draft until "Save meaning" (D-147, D-148). */
    newMeaning: 'New meaning',
    /** Leaving the editor with unsaved changes (D-147). */
    leaveTitle: 'Leave without saving?',
    leaveBody: 'This term has unsaved changes. They will be lost.',
    leave: 'Leave',
    stay: 'Stay',
    noMeanings: 'No meanings yet. Add one to give this term translations or glosses.',
    alsoUsedBy: 'Also used by:',
    alsoUsedByHelp: 'An edit to this meaning changes it for these terms too.',
    backTo: 'Back to “',
    backToEnd: '”',
    moveUp: (n: number) => `Move meaning ${n} up`,
    moveDown: (n: number) => `Move meaning ${n} down`,
    removeMeaning: 'Remove from this term',
    removeMeaningTitle: (n: number) => `Remove meaning ${n} from this term?`,
    /** The card wording (PRD §9.3), used in the editor too. */
    gloss: 'Gloss (definition/explanation)',
    translations: 'Translations',
    synonyms: 'Synonyms',
    otherSynonyms: 'Other synonyms',
    hints: 'Hints',
    hintsHelp:
      'The term is bold on the card by itself. To bold other words instead, wrap them in **.',
    literal: 'Literally',
    literalHelp: 'Word for word, when it differs from the translation. Shown last on the card.',
    literalSameAsTranslation: 'Same as the translation',
    literalSameAsTranslationHelp: 'Only with exactly one translation in this language.',
    literalSameNote: 'The card shows “Trans. + literal”.',
    copyGloss: (lang: string) => `Copy the ${lang} gloss`,
    glossPlaceholder: 'A gloss (definition/explanation), if it helps',
    addTermPlaceholder: 'Find a term (or create one)',
    addTermLabel: (kind: string, lang: string) => `Add to ${lang} ${kind.toLowerCase()}`,
    openTerm: (text: string) => `Open “${text}”`,
    unlinkTerm: (text: string) => `Take “${text}” off this meaning`,
    /** × on a term with hints or other synonyms in the meaning (D-287). */
    unlinkTitle: (text: string) => `Take “${text}” off this meaning?`,
    unlinkBody: 'What it has in this meaning is deleted with it, once you save:',
    unlinkConfirm: 'Take off',
    keep: 'Keep',
    /** Under "Remove meaning N from this term?" when the term has something in it (D-287). */
    removeMeaningLoses: 'Deleted with it:',
    termCardNo: 'Card: No',
    suggestions: 'Suggestions',
    /** The duplicate guard (PRD §7). */
    guardTitle: (text: string) => `“${text}” already has meanings. Is it one of these?`,
    guardBody: 'Joining keeps one meaning for both terms instead of two copies.',
    guardJoin: 'Use this meaning',
    guardNew: 'No, a new meaning',
    guardWillJoin: 'This term will join the meaning:',
    guardUndo: 'Don’t join',
    warnings: 'Warnings',
    preview: 'Preview as learner',
    previewBackIn: 'Show the back in',
    /** The two sides of the card, both shown at once, as on a phone (D-141). */
    previewFront: 'Front',
    previewBack: 'Back',
    previewReady: 'ready',
    previewInactive: 'inactive',
    /** A direction turned off in Languages (D-259). */
    previewOff: 'off',
    previewOffNote: (from: string, to: string) =>
      `${from} → ${to} is off: learners won’t see this card until it is switched on in Languages.`,
    /** D-291: the same translation as another meaning, and no gloss to tell them apart. */
    sameTranslationNote: (n: number, other: number, lang: string) =>
      `Meaning ${n} shows the same translation as meaning ${other}: add a ${lang} gloss so learners can tell them apart.`,
    previewInactiveNote: (name: string) =>
      `${name} is inactive: learners won’t see this card until it is switched on in Languages.`,
    /** Inactive languages in the editor (D-027). */
    inactiveOption: (name: string) => `${name} (inactive)`,
    inactiveLanguageNote: (name: string) =>
      `${name} is inactive: learners don’t see it yet. Switch it on in Languages when its content is ready.`,
    inactiveShort: '(inactive)',
    deleteTerm: 'Move to Trash',
    deleteTitle: (text: string) => `Move “${text}” to Trash?`,
    deleteBody:
      'It disappears from practices, known terms and saved cards at once. You can restore it from Trash until it is purged.',
    deleted: 'Moved to Trash',
    notFound: 'This term doesn’t exist or is in Trash.',
    back: 'All terms',
    version: (v: number) => `Version ${v}`,
    savedBy: (n: number) => `Saved by ${n} ${n === 1 ? 'learner' : 'learners'}`,
    duplicate: 'Open the existing term',
    termWord: 'Term',
    meaningWord: 'Meaning',
    unsavedChanges: (n: number) => (n === 1 ? '1 unsaved change' : `${n} unsaved changes`),
    discard: 'Discard',
    saveKeys: 'Ctrl+S',
    more: 'More actions',
    sampleSet: 'Sample set',
    cardTip: 'On: plays in practices. Terms created as translations start with Card off.',
    sampleSetTip: 'Guests play only Sample-set cards. With Card off, nobody plays it.',
    addTopic: 'Add a topic',
    removeTopic: (name: string) => `Remove the topic ${name}`,
    /** The language switch (D-293): whose translations and gloss each meaning shows under the term's own part. */
    switchLabel: 'Translations into',
    /** Its last choice: the card in the term's own language, with only the gloss. */
    glossCard: (lang: string) => `${lang} gloss card`,
    cardEmpty: 'empty',
    translationsTip: (lang: string) =>
      `Same meaning, in ${lang}. Each is a real term with its own page.`,
    synonymsTip: 'Same meaning: real terms that share its translations and glosses.',
    otherSynonymsTip: "Close in meaning: plain text, shown only on this term's cards.",
    /** The two parts of a meaning: what only the chosen card shows, and what every card shows. */
    /** A meaning's top part: the term's own language, the same whatever the switch shows (D-293). */
    partTerm: (lang: string) => `${lang} · this term`,
    /** A gloss field's name, for screen readers: a meaning has one per part. */
    glossOf: (lang: string) => `${lang} gloss`,
    /** What a meaning not yet on the chosen card is, from another card. */
    aboutCard: (lang: string) => `${lang} card:`,
    otherSynonymPlaceholder: 'Add a close word (text only)',
    glossLabel: 'Gloss',
    glossHint: 'A definition or explanation, if it helps',
    hintPlaceholder: 'Add a hint (text only)',
    literalPlaceholder: 'Add a word-for-word translation…',
    entry: (label: string, n: number) => `${label} ${n}`,
    addTo: (label: string) => `Add: ${label}`,
    moveEntry: (entry: string) => `Move “${entry}”: drag it, or press ↑ or ↓`,
    removeEntry: (entry: string) => `Remove “${entry}”`,
    removeMeaningBodyOnSave:
      'Terms that still use it keep it. A meaning no term uses any more is deleted with its glosses, once you save.',
    removeMeaningN: (n: number) => `Remove meaning ${n} from this term`,
    joinsOnSave:
      'This term joins this meaning when you save. Its glosses and terms can be edited after that.',
    guardDropTitle: 'Use that meaning instead?',
    guardDropBody: 'Its glosses and terms replace the ones you typed here. Your hints stay.',
    notOnCard: (n: number, lang: string, isGloss: boolean) =>
      isGloss
        ? `Meaning ${n} isn’t on this card yet: add a gloss in ${lang}.`
        : `Meaning ${n} isn’t on this card yet: add a translation or gloss in ${lang}.`,
    awaitingUnsaved: 'Save or discard your changes first.',
    saveFailed: 'Not saved.',
    changedElsewhere:
      'Not saved: this term was changed somewhere else meanwhile. What you typed is still here.',
    loadSaved: 'Load the saved version',
  },
  list: {
    add: 'Add',
    empty: 'No entries yet.',
    cancel: 'Cancel',
    copyEntry: (entry: string) => `Copy “${entry}”`,
    copied: 'Copied',
    termNotFound: 'Term not found: wrap words in ** to bold them.',
    full: (max: number) => `At most ${max} entries`,
  },
  /** Quick terms (D-274): typed in a hurry on the Home page or here, made into terms later. */
  quickTerms: {
    title: 'Quick terms',
    accessExpired: 'Admin sign-in expired.',
    signingIn: 'Opening the Cloudflare sign-in…',
    signInHint: 'Cloudflare asks for a new code about once a day.',
    signInAgain: 'Sign in again',
    unreachable: 'Couldn’t reach FlipGloss. Check your connection and try again.',
    language: 'Language',
    text: 'Term',
    /** No "…": in a right-to-left field it would show at the start. */
    textPlaceholder: 'Type a term',
    note: 'Note (optional)',
    add: 'Add',
    adding: 'Adding…',
    /** On the Home page, as the panel closes after an add. */
    saved: (text: string, waiting: number | undefined) =>
      `“${text}” saved${waiting === undefined ? '' : ` · ${waiting} waiting`}`,
    seeAll: 'See all',
    close: 'Close',
    waiting: (n: number) => `Waiting · ${n}`,
    empty: 'Nothing waiting. Terms you add here wait for you to make them into terms.',
    makeTerm: 'Make a term',
    /** A term with the same letters exists already (vowel marks aside). */
    alreadyTerm: 'Already a term:',
    remove: (text: string) => `Remove “${text}”`,
    /** A row's fields, edited in place (D-277). */
    termField: (text: string) => `Term “${text}”`,
    noteField: (text: string) => `Note on “${text}”`,
    noteHint: 'Add a note',
    copyTerm: (text: string) => `Copy “${text}”`,
    copyNote: (text: string) => `Copy the note on “${text}”`,
    edited: 'Saved',
    /** Uncovered as a row is swiped left. */
    swipeRemove: 'Remove',
    /** In the Undo bar, under the term. */
    removed: 'Removed',
    undo: 'Undo',
    undoLabel: (text: string) => `Undo: keep “${text}”`,
    removeFailed: 'Couldn’t remove it. Please try again.',
    age: {
      minutes: (n: number) => (n < 1 ? 'just now' : `${n} min`),
      hours: (n: number) => `${n} h`,
      days: (n: number) => `${n} d`,
    },
    /** Above the New term form, when it was opened from a quick term. */
    fromQuick: 'From a quick term',
  },
  /**
   * Fixing a card from a practice (D-281): ✎ on the card opens "Fix this card"; "Flag for later"
   * keeps it, with a note, in the "To fix" list on Quick terms.
   */
  /** The Resolve page (D-288): the meanings around a term, fixed together. */
  meanings: {
    title: (text: string) => `Meanings around “\u2068${text}\u2069”`,
    openTerm: (text: string) => `← “\u2068${text}\u2069”`,
    noSuchTerm: (text: string) => `No term “\u2068${text}\u2069” in this language.`,
    /** The Meanings list (D-289): every meaning, warnings first; a row opens its Resolve page. */
    list: {
      title: 'Meanings',
      refresh: 'Refresh',
      search: 'Text or ID',
      language: 'Language',
      allLanguages: 'All languages',
      onlyWarnings: 'Only with warnings',
      showReviewed: 'Show reviewed',
      sort: 'Sort',
      sorts: { warnings: 'Warnings first', recent: 'Recently changed', az: 'A–Z' },
      count: (total: number, warned: number) =>
        `${total.toLocaleString('en')} ${total === 1 ? 'meaning' : 'meanings'} · ${warned.toLocaleString('en')} with warnings`,
      empty: 'No meaning matches.',
      meaningColumn: 'Meaning (ID)',
      termsColumn: 'Terms',
      glossesColumn: 'Glosses',
      warningsColumn: 'Warnings',
      open: (terms: string) => `Resolve the meanings around “\u2068${terms}\u2069”`,
      noTerms: 'No terms',
      warning: {
        similar: (lang: string, words: string) =>
          `May be the same meaning as (${lang} glosses share ${words}):`,
        crowded: (count: number, lang: string) =>
          `${count} ${lang} terms: do they all mean the same?`,
        oneLanguage: 'Terms in one language only.',
        samePair: (x: string, y: string) =>
          `“\u2068${x}\u2069” and “\u2068${y}\u2069” are together on this one and on:`,
      },
      /** "Reviewed" (D-290): looked at, not a problem; it holds until those glosses or terms change. */
      review: 'Not a problem: mark it reviewed',
      reviewed: 'Reviewed',
      reviewedToast: 'Marked reviewed',
      unreview: 'Show this warning again',
      goTo: (id: string) => `Go to meaning ${id}`,
    },
    resolve: 'Resolve…',
    resolveHelp:
      'This meaning and the meanings around it, side by side: move terms, merge meanings',
    more: (total: number, shown: number) =>
      `Showing ${shown} of ${total} meanings: open this page from another term to see the rest.`,
    meaning: (letter: string) => `Meaning ${letter}`,
    idLabel: 'ID',
    menu: (letter: string) => `Meaning ${letter}: more`,
    glossIn: (lang: string) => `Gloss · ${lang}`,
    glossPlaceholder: 'Add a gloss (definition/explanation)',
    noHints: 'No hints',
    otherSynonymLead: 'Other synonym: ',
    addTerm: (lang: string) => `Add a ${lang} term`,
    findTerm: 'Find a term',
    cardNo: 'Card: No',
    card: 'card',
    termMenu: (text: string, letter: string) => `“\u2068${text}\u2069” · on meaning ${letter}`,
    listsMove: (n: number) =>
      n === 1
        ? 'Its hint here moves with it.'
        : `Its ${n} hints and other synonyms here move with it.`,
    moveTo: 'Move to another meaning',
    alsoAdd: 'Also add to another meaning',
    newMeaning: 'A new meaning',
    openInEditor: 'Open in the term editor',
    takeOff: 'Take off this meaning',
    deletes: (n: number) => (n === 1 ? 'deletes 1 hint' : `deletes ${n} hints and synonyms`),
    entryMenu: (entry: string) => `“\u2068${entry}\u2069”`,
    moveEntryTo: 'Move to the same term on',
    deleteEntry: 'Delete',
    mergeInto: 'Merge into',
    mergeTitle: (from: string, into: string) => `Merge ${from} into ${into}?`,
    mergeBody: (into: string) =>
      `Both have a gloss in these languages. Pick the one ${into} keeps; the other is deleted on Save.`,
    merge: 'Merge',
    mergedInto: (letter: string) => `Merged into ${letter}`,
    unmerge: 'Take the merge back',
    deletedOnSave: 'deleted on Save',
    noTermsLeft: 'No terms left: deleted on Save.',
    notes: {
      similar: (a: string, b: string, lang: string, words: string) =>
        `${a} and ${b} may be the same: their ${lang} glosses share ${words}.`,
      mergeAction: (a: string, b: string) => `Merge ${b} into ${a}…`,
      hint: (text: string, letter: string) =>
        `A hint of “\u2068${text}\u2069” on ${letter} doesn’t contain the term.`,
      oneLanguage: (letter: string) => `${letter} has terms in one language only.`,
      crowded: (letter: string, count: number, lang: string) =>
        `${letter} has ${count} ${lang} terms: do they all mean the same?`,
      samePair: (a: string, b: string, x: string, y: string) =>
        `“\u2068${x}\u2069” and “\u2068${y}\u2069” are together on both ${a} and ${b}.`,
      show: 'Show',
    },
    reviewTitle: 'What Save does',
    cardsTitle: 'Cards that change for learners',
    noCards: 'No card that learners see changes.',
    notPlayable: 'not playable',
    stopsPlayable: (n: number) =>
      n === 1 ? '1 card stops being playable.' : `${n} cards stop being playable.`,
    confirmTitle: 'Save these changes?',
    confirmUnplayable: 'Some cards stop being playable. Save anyway?',
    hintsChange: 'hints or synonyms change',
    review: 'Review and save',
    stale:
      'The meanings around this term were changed elsewhere. Your changes are still here, but they can’t be saved over the new ones.',
    loadSaved: 'Load the saved version',
    saved: 'Meanings saved',
  },
  cardFix: {
    title: 'Fix this card',
    /** "EN → HE": the card's direction. */
    direction: (from: string, to: string) => `${from.toUpperCase()} → ${to.toUpperCase()}`,
    fullEditor: 'Full editor',
    close: 'Close',
    /** After Save: the practice shows the card as fixed. */
    saved: 'Card saved',
    notPlayable: 'Saved. This card is no longer playable, so it leaves the next practices.',
    closeTitle: 'Close without saving?',
    closeBody: 'Your changes to this card will be lost.',
    closeAnyway: 'Close',
    keepEditing: 'Keep editing',
    flagLater: 'Flag for later',
    fixNow: 'Fix it now',
    note: 'What to fix (optional)',
    notePlaceholder: 'A typo in the second hint',
    flag: 'Flag',
    flagging: 'Flagging…',
    /** As the sheet closes after a flag. */
    flagged: (toFix: number | undefined) =>
      `Flagged${toFix === undefined ? '' : ` · ${toFix} to fix`}`,
    /** A flagged card, opened again: its note. */
    flaggedNote: 'Flagged to fix:',
    noNote: 'no note',
    markFixed: 'Fixed',
    markFixedLabel: (text: string) => `Mark “${text}” fixed`,
    /** The list on Quick terms. */
    toFix: (n: number) => `To fix · ${n}`,
    fix: 'Fix',
    fixLabel: (text: string) => `Fix “${text}”`,
    /** In the Undo bar, under the term. */
    fixed: 'Fixed',
    undoLabel: (text: string) => `Undo: keep “${text}” to fix`,
    removeFailed: 'Couldn’t mark it fixed. Please try again.',
  },
  trash: {
    title: 'Trash',
    empty: 'Trash is empty.',
    deletedBy: (name: string) => `Deleted by ${name}`,
    deletedAt: (date: string) => `Deleted ${date}`,
    purgesIn: (h: number, m: number) => `Purges in ${h}h ${m}m`,
    purgeSoon: 'Purges at the next hourly run',
    retention: (hours: number) => `Terms are purged permanently ${hours} hours after deletion.`,
    restore: 'Restore',
    restored: 'Term restored',
    purge: 'Purge now',
    purgeTitle: (text: string) => `Permanently delete “${text}”?`,
    purgeBody:
      'This can’t be undone. Learners’ known marks and saved cards for it are deleted too. A snapshot stays in the audit log.',
    purgeConfirmLabel: 'Type PURGE to confirm',
    purged: 'Term purged',
  },
  topics: {
    title: 'Topics',
    slug: 'Slug',
    slugHelp: 'Used in CSV files. Lowercase letters, digits and dashes.',
    slugNeeded: 'Type a slug in English letters, e.g. food.',
    slugInvalid: 'Use lowercase English letters, digits and single dashes, e.g. home-garden.',
    slugTaken: (name: string) => `Already used by “${name}”.`,
    name: 'Name',
    /** Shown to learners in the Hebrew UI (D-080); empty = they see the Name. */
    nameHe: 'Hebrew name',
    terms: (n: number) => `${n} ${n === 1 ? 'term' : 'terms'}`,
    add: 'Add topic',
    /** "Can't be combined with" (D-046). */
    excludesLabel: (name: string) => `${name}: can't be combined with`,
    /** The list's column headings on desktop (D-061); on phones they label the fields. */
    columns: {
      topic: 'Topic',
      excludes: 'Can’t be combined with',
      active: 'Active',
      order: 'Order',
    },
    /** No pairing: the topic combines with any other (D-061). */
    noExclusion: '— (none)',
    /** The built-in "Other" row, in place of its settings (D-298). */
    builtinNote: 'Terms with no topic',
    created: 'Topic created',
    updated: 'Topic updated',
    deleted: 'Topic deleted',
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteBody: 'Only topics without terms can be deleted.',
    activeLabel: (name: string) => `${name} active`,
    empty: 'No topics yet.',
  },
  languages: {
    title: 'Languages',
    help: 'Learners see only active languages. An inactive language stays available here, in the editor and in CSV import, so its content can be prepared first; its data is kept.',
    direction: 'Direction',
    script: 'Script',
    activeLabel: (name: string) => `${name} active`,
    /** The directions grid (D-259). */
    directionsTitle: 'Practice directions',
    directionsHelp:
      'Learners and guests can practise a ticked direction when both languages are active. The number is its cards ready to practise; the same language twice means gloss cards.',
    frontIn: 'Front in',
    backIn: 'Back in',
    inactiveMark: 'inactive',
    directionLabel: (from: string, to: string, cards: number) =>
      `${from} → ${to}, ${cards} ${cards === 1 ? 'card' : 'cards'}`,
    addTitle: 'Add a language',
    addHelp:
      'A new language starts inactive. Add its terms and glosses, check them in the preview, then tick Active.',
    preset: 'Language',
    presetChoose: 'Choose a language…',
    presetOther: 'Other (type the details)',
    code: 'Code',
    codeHelp: 'Lowercase ISO 639 code, e.g. ar, fr, pt-br. It can’t be changed later.',
    codeInvalid: 'Use 2–3 lowercase letters, optionally with a region (pt-br).',
    codeTaken: (name: string) => `Already used by ${name}.`,
    name: 'Name (in English)',
    nativeName: 'Native name',
    /** Its name in the Hebrew UI (D-280); needed before it can be turned on. */
    nameHe: 'Hebrew name',
    nameHeMissing: 'no Hebrew name yet',
    dirLtr: 'Left to right',
    dirRtl: 'Right to left',
    scriptHelp: '4-letter ISO 15924 code, e.g. Latn, Hebr, Arab, Cyrl. It can’t be changed later.',
    scriptInvalid: 'Unknown script code. Use one such as Latn, Hebr, Arab or Cyrl.',
    add: 'Add language',
    adding: 'Adding…',
    added: (name: string) => `${name} added (inactive)`,
    saved: 'Language saved',
    /** Delete (D-295): an inactive language only; the server refuses one still in use. */
    deleteLabel: (name: string) => `Delete ${name}`,
    deleteTitle: (name: string) => `Delete ${name}?`,
    deleteBody:
      'It leaves every admin list: Gaps, the term editor, import and practice directions. Only a language nothing uses can be deleted. To use it again later, add it again.',
    deleted: (name: string) => `${name} deleted`,
    /** The card's labels in this language (D-229); an empty one shows the English placeholder. */
    cardLabels: 'Card labels',
    cardLabelsHelp: 'Shown on cards in this language. Empty = the English label.',
    labelFields: {
      translation: 'Translation',
      translationAlsoLiteral: 'Translation, also literally',
      gloss: 'Gloss',
      literal: 'Literally',
      synonyms: 'Synonyms',
      noSynonyms: 'None (read for “–”)',
      noHints: 'No hints',
    },
  },
  users: {
    title: 'Users',
    searchPlaceholder: 'Name or email',
    owner: 'Owner',
    admin: 'Admin',
    banned: 'Banned',
    joined: (date: string) => `Joined ${date}`,
    lastSeen: (date: string) => `Last seen ${date}`,
    neverSeen: 'Not seen yet',
    makeAdmin: 'Make admin',
    removeAdmin: 'Remove admin',
    ban: 'Ban',
    unban: 'Unban',
    banTitle: (name: string) => `Ban ${name}?`,
    banBody: 'They are signed out everywhere and can’t sign-in until unbanned.',
    banReason: 'Reason (optional)',
    updated: 'User updated',
    empty: 'No users found.',
    you: 'You',
    /** The learner's own saved-cards limit (FR-A43). */
    savedLimit: 'Saved cards limit',
    savedLimitHelp: (n: number) => `Empty = the default (${n}).`,
    savedLimitSave: 'Save limit',
  },
  settings: {
    title: 'Settings',
    saved: 'Settings saved',
    /** Short help texts under some fields. */
    hints: {
      'practice.continueSeconds':
        'On the break between rounds, Continue counts down and moves on by itself. 0 turns it off.',
      'practice.nextSeconds':
        'After “I don’t know”, Next counts down and moves to the next card by itself. 0 turns it off.',
      'practice.knockMinutes':
        'A practice left without a tap knocks on the card after this many minutes, and again every as many. 0 turns it off. Must be shorter than the time below.',
      'practice.idleExitMinutes':
        'A practice left without a tap this long ends and goes back to Home (no sign-out); what was marked is kept.',
      'practice.maxSize':
        'The largest number allowed in the choices above. Settings won’t save if a choice is bigger.',
      'stats.registeredUsersMin':
        'Guests and learners see the count under the slogan only from this number. Admins always see it.',
      'saved.enabled': 'Off: learners can’t add saved cards; viewing and removing still work.',
      'saved.limitDefault': 'Each learner’s limit, unless set for them on the Users page.',
      'users.cardsPerDay': 'Saved-card practices count too.',
      'cloudflare.plan':
        'Set it to your Cloudflare plan, so Usage and Backups use its limits. It changes nothing in Cloudflare.',
    },
    groups: {
      defaults: 'Start card defaults',
      practices: 'Practices',
      guests: 'Guests',
      learners: 'Signed-in learners',
      home: 'Home page',
      maintenance: 'Maintenance',
      trash: 'Trash',
      usage: 'Usage',
    },
    plans: { free: 'Free', paid: 'Workers Paid' },
    labels: {
      'defaults.sourceLang': 'Default source language',
      'defaults.targetLang': 'Default target language',
      'defaults.topicId': 'Default topic',
      'practice.sizeOptions': 'Cards per practice: choices (comma-separated)',
      'practice.defaultSize': 'Cards per practice: default',
      'practice.maxSize': 'Cards per practice: maximum',
      'guests.enabled': 'Guests can start practices',
      'guests.practiceSize': 'Cards per practice',
      'guests.practicesPerDay': 'Practices per day (per network)',
      'users.cardsPerDay': 'Cards per day',
      'stats.registeredUsersMin': 'Show “Registered users” from',
      'saved.enabled': 'Saving cards',
      'saved.limitDefault': 'Saved cards (default limit)',
      'saved.dailyChangesMax': 'Saves and removals per day',
      'practice.continueSeconds': 'Seconds before the next round starts',
      'practice.nextSeconds': 'Seconds before the next card (after “I don’t know”)',
      'practice.knockMinutes': 'Knock on the card after (minutes idle)',
      'practice.idleExitMinutes': 'Back to Home after (minutes idle)',
      'maintenance.enabled': 'Maintenance mode',
      'maintenance.message': 'Maintenance message',
      'trash.retentionHours': 'Hours before Trash is purged',
      'cloudflare.plan': 'Cloudflare plan',
    } as Record<string, string>,
    general: 'All topics',
    topicsGroup: 'Topics',
  },
  import: {
    title: 'CSV import',
    help: 'Upload a CSV in the FlipGloss format (one row per term in one meaning). In Excel, save as “CSV UTF-8 (Comma delimited)”. Imports only add: they never delete or overwrite.',
    template: 'Download the template',
    file: 'CSV file (a large file is sent in parts)',
    part: (n: number, total: number) => `Part ${n} of ${total}`,
    partsNote: (n: number) => `Large file: sent in ${n} parts, each meaning’s rows kept together.`,
    createTopics: 'Create missing topics',
    dryRun: 'Check the file (dry run)',
    checking: 'Checking…',
    commit: 'Import',
    committing: 'Importing…',
    committed: 'Import complete',
    resultTitle: 'Result',
    dryRunTitle: 'Dry run: nothing was written yet',
    readyToCommit: 'No errors. You can import this file.',
    fixErrors: 'Fix the errors in the file and check it again.',
    totals: {
      newTerms: 'New terms',
      mergedTerms: 'Merged into existing terms',
      newMeanings: 'New meanings',
      newLinks: 'New term–meaning links',
      newGlosses: 'New glosses (definition/explanation)',
      newHints: 'New hints',
      newOtherSynonyms: 'New other synonyms',
      newLiteralEntries: 'New literal translations',
      newTopics: 'New topics',
      skippedDuplicates: 'Skipped duplicates',
      sampleSetChanges: 'Sample set changes',
    } as Record<string, string>,
    errors: (n: number) => `${n} ${n === 1 ? 'error' : 'errors'}`,
    warnings: (n: number) => `${n} ${n === 1 ? 'warning' : 'warnings'}`,
    row: 'Row',
    column: 'Column',
    message: 'Message',
    fileLevel: 'File',
    skippedConcurrent: (n: number) =>
      `${n} ${n === 1 ? 'term was' : 'terms were'} edited during the import and left unchanged. Import the file again to merge them.`,
  },
  audit: {
    title: 'Audit log',
    refresh: 'Refresh',
    updated: (time: string) => `updated ${time}`,
    actor: 'Actor (id or email)',
    action: 'Action (prefix)',
    entityType: 'Entity type',
    from: 'From',
    to: 'To',
    system: 'System',
    time: 'Time',
    actionColumn: 'Action',
    entityColumn: 'Entity',
    idColumn: 'ID',
    actorColumn: 'Actor',
    details: 'Details',
    hideDetails: 'Hide details',
    empty: 'No entries match.',
  },
} as const;
