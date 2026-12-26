import { useCallback, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, Route, Routes, ScrollRestoration, useMatch } from 'react-router';
import { LOGO_BOX, LogoContent } from '../../components/Logo';
import { HomeIcon } from '../../components/Icons';
import { reloadIfNewVersion } from '../../lib/app-update';
import { useSession } from '../../lib/session';
import { adminStrings as s } from '../../strings-admin';
import { adminApi, CARD_FLAGS_QUERY } from './admin-api';
import { AuditPage } from './AuditPage';
import { TopicsPage, LanguagesPage } from './CatalogPages';
import { Dashboard, LiveVersion } from './Dashboard';
import { ImportPage } from './ImportPage';
import { BackupsPage } from './BackupsPage';
import { LearnersPage } from './LearnersPage';
import { LogsPage } from './LogsPage';
import { PerformancePage } from './PerformancePage';
import { MeaningsPage } from './meanings/MeaningsPage';
import { ResolvePage } from './meanings/ResolvePage';
import { QuickTermsPage } from './QuickTermsPage';
import { QUICK_TERMS_QUERY } from './QuickTermForm';
import { SecretsPage } from './SecretsPage';
import { NAV_ICONS, TOP_BAR_ICONS, type NavIcon } from './NavIcons';
import { SettingsPage } from './SettingsPage';
import { TrashPage } from './TrashPage';
import { NewTermPage } from './NewTermPage';
import { TermEditorPage } from './term-editor/TermEditorPage';
import { TermsPage } from './TermsPage';
import { ErrorState, Loading } from './ui';
import { StoragePage, STORAGE_QUERY } from './StoragePage';
import { UsagePage } from './UsagePage';
import { UsersPage } from './UsersPage';
import {
  dailyLimitKind,
  dailyLimitTime,
  isDailyLimit,
  useDailyLimitError,
} from '../../lib/daily-limit';

/** The top bar's square icon buttons (D-276), the size and frame of the app's house (D-086). */
const iconButton =
  'flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[10px] border border-border text-text transition-colors';

type NavItem = {
  to: string;
  label: string;
  icon: NavIcon;
  end?: boolean;
  status?: 'usage' | 'storage' | 'backups' | 'secrets';
  /** How many are waiting, after the name (quick terms and cards to fix, D-274, D-281). */
  count?: 'quickTerms';
};

/**
 * The menu in sections (D-194): the Dashboard, then Content, People and System, with Settings and the
 * API docs apart at the end. Trash is with the content it holds.
 */
const NAV: { label: string | null; items: NavItem[] }[] = [
  { label: null, items: [{ to: '/admin', label: s.nav.dashboard, icon: 'dashboard', end: true }] },
  {
    label: s.nav.groups.content,
    items: [
      {
        to: '/admin/quick-terms',
        label: s.nav.quickTerms,
        icon: 'quickTerms',
        count: 'quickTerms',
      },
      { to: '/admin/terms', label: s.nav.terms, icon: 'terms' },
      { to: '/admin/meanings', label: s.nav.meanings, icon: 'meanings' },
      { to: '/admin/topics', label: s.nav.topics, icon: 'topics' },
      { to: '/admin/languages', label: s.nav.languages, icon: 'languages' },
      { to: '/admin/import', label: s.nav.import, icon: 'import' },
      { to: '/admin/trash', label: s.nav.trash, icon: 'trash' },
    ],
  },
  {
    label: s.nav.groups.people,
    items: [
      { to: '/admin/users', label: s.nav.users, icon: 'users' },
      { to: '/admin/learners', label: s.nav.learners, icon: 'learners' },
    ],
  },
  {
    label: s.nav.groups.system,
    items: [
      { to: '/admin/usage', label: s.nav.usage, icon: 'usage', status: 'usage' },
      { to: '/admin/storage', label: s.nav.storage, icon: 'storage', status: 'storage' },
      { to: '/admin/performance', label: s.nav.performance, icon: 'performance' },
      { to: '/admin/backups', label: s.nav.backups, icon: 'backups', status: 'backups' },
      { to: '/admin/logs', label: s.nav.logs, icon: 'logs' },
      { to: '/admin/audit', label: s.nav.audit, icon: 'audit' },
      { to: '/admin/secrets', label: s.nav.secrets, icon: 'secrets', status: 'secrets' },
    ],
  },
];

type Attention = 'ok' | 'warn' | 'danger';

/** A yellow or red dot after Usage, Storage, Backups or Secrets when they need attention (nothing when all is well). */
function StatusDot({ status }: { status: Attention | undefined }) {
  if (!status || status === 'ok') return null;
  return (
    <span className="ms-auto flex items-center" data-testid="nav-dot">
      <span
        aria-hidden="true"
        className={`h-2 w-2 rounded-full ${status === 'danger' ? 'bg-dontknow' : 'bg-hint'}`}
      />
    </span>
  );
}

/**
 * The admin area (PRD §7, §9.7), lazy-loaded so learners never download it. Showing it only to
 * admins is cosmetic: every /api/admin call is checked by both locks on the server.
 */
export function AdminApp() {
  const session = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  // The logo tapped: its name plays again on each tap (D-238).
  const [logoTaps, setLogoTaps] = useState(0);
  // The top bar stays at the top while the page scrolls (md and up); its height places what
  // stays below it (the menu, the term editor's header).
  const [topBarHeight, setTopBarHeight] = useState(0);
  const topBar = useCallback((el: HTMLElement | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setTopBarHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // The term editor uses more of a wide screen: editing on the left, the preview on the right (D-141).
  const editorMatch = useMatch('/admin/terms/:id');
  const dashboardMatch = useMatch('/admin');
  // Secrets: a table of nine columns on a wide screen (D-223).
  const secretsMatch = useMatch('/admin/secrets');
  // The Resolve page: its meanings side by side (D-288).
  const resolveMatch = useMatch('/admin/meanings/around/:termId');
  // The Meanings list: four columns, the warnings last (D-289).
  const meaningsMatch = useMatch('/admin/meanings');
  const wide =
    (editorMatch !== null && editorMatch.params.id !== 'new') ||
    secretsMatch !== null ||
    resolveMatch !== null ||
    meaningsMatch !== null;

  // The menu's dots: the same queries as the Dashboard's rows (cached, so no extra requests there).
  const isAdmin = session.user?.role === 'admin';
  const usage = useQuery({
    queryKey: ['admin', 'usage'],
    queryFn: adminApi.usage,
    enabled: isAdmin,
  });
  const storage = useQuery({
    queryKey: STORAGE_QUERY,
    queryFn: adminApi.storage,
    enabled: isAdmin,
  });
  const backups = useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: adminApi.backups,
    enabled: isAdmin,
  });
  const secrets = useQuery({
    queryKey: ['admin', 'secrets'],
    queryFn: adminApi.secrets,
    enabled: isAdmin,
  });
  const quickTerms = useQuery({
    queryKey: QUICK_TERMS_QUERY,
    queryFn: adminApi.quickTerms,
    enabled: isAdmin,
  });
  const cardFlags = useQuery({
    queryKey: CARD_FLAGS_QUERY,
    queryFn: adminApi.cardFlags,
    enabled: isAdmin,
  });
  const waiting =
    (quickTerms.data?.quickTerms.length ?? 0) + (cardFlags.data?.cardFlags.length ?? 0);
  const counts = { quickTerms: quickTerms.data || cardFlags.data ? waiting : undefined };
  const statuses = {
    usage: usage.data?.status,
    storage: storage.data?.status,
    backups: backups.data?.status,
    secrets: secrets.data?.status,
  };

  if (session.loading) return <Loading />;
  // Who is signed in couldn't be read (the daily database limit, D-304, or any failure): say so,
  // not "Admins only".
  if (!session.user && session.error !== undefined) {
    return (
      <main
        id="main"
        className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-4 text-center"
      >
        {isDailyLimit(session.error) ? (
          <p role="alert" data-testid="daily-limit-banner">
            {s.common.dailyLimitBanner(
              dailyLimitKind(session.error),
              dailyLimitTime(session.error, undefined),
            )}
          </p>
        ) : (
          <ErrorState onRetry={() => window.location.reload()} />
        )}
        <a href="/" className="text-accent">
          {s.nav.backToApp}
        </a>
      </main>
    );
  }
  if (session.user?.role !== 'admin') {
    return (
      <main
        id="main"
        className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 px-4 text-center"
      >
        <h1 className="text-2xl font-semibold">{s.denied.title}</h1>
        <p className="text-muted">{s.denied.body}</p>
        <a href="/" className="text-accent">
          {s.nav.backToApp}
        </a>
      </main>
    );
  }

  const link = ({ isActive }: { isActive: boolean }) =>
    `flex min-h-10 items-center gap-3 rounded-[10px] px-3 ${isActive ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`;
  const entry = (item: NavItem) => {
    const status = item.status ? statuses[item.status] : undefined;
    const attention = status === 'warn' || status === 'danger' ? status : null;
    return (
      <NavLink
        key={item.to}
        to={item.to}
        end={item.end ?? false}
        className={link}
        // The dot's meaning is in the link's name: "Backups (urgent)".
        aria-label={attention ? `${item.label} (${s.nav.attention[attention]})` : undefined}
        onClick={() => setMenuOpen(false)}
      >
        {NAV_ICONS[item.icon]}
        <span>{item.label}</span>
        {item.count && counts[item.count] ? (
          <span className="ms-auto text-xs text-muted tabular-nums">{counts[item.count]}</span>
        ) : null}
        <StatusDot status={status} />
      </NavLink>
    );
  };
  const nav = (
    <nav aria-label={s.title} className="flex flex-col gap-4">
      {NAV.map((group, i) => (
        <div
          key={group.label ?? i}
          role={group.label ? 'group' : undefined}
          aria-label={group.label ?? undefined}
          className="flex flex-col gap-0.5"
        >
          {group.label && (
            <span
              aria-hidden="true"
              className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-text uppercase"
            >
              {group.label}
            </span>
          )}
          {group.items.map(entry)}
        </div>
      ))}
      {/* Settings and the API docs, apart at the end. */}
      <div className="flex flex-col gap-0.5 border-t border-border pt-3">
        {entry({ to: '/admin/settings', label: s.nav.settings, icon: 'settings' })}
        <a
          href="/api/admin/docs"
          target="_blank"
          rel="noopener"
          className="flex min-h-10 items-center gap-3 rounded-[10px] px-3 text-muted hover:text-text"
        >
          {NAV_ICONS.docs}
          <span>
            {s.nav.docs} <span aria-hidden="true">&nbsp;↗</span>
          </span>
        </a>
      </div>
    </nav>
  );

  return (
    <div
      className="admin-page flex min-h-dvh flex-col"
      style={{ '--admin-top': `${topBarHeight}px` } as CSSProperties}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      {/* One top bar on every screen (D-077): the logo, and top right icons (D-276): the Dashboard,
          the house (to the app) and, on phones, the menu. On the Dashboard its own icon keeps its
          place, off, as the house does on the app's Home (D-086). The logo is the app's, in the
          app's place, with the same width and padding as the app's top bar, so going from the app
          to admin moves nothing (D-286). */}
      <header
        ref={topBar}
        className="page-bg border-b border-border md:sticky md:top-0 md:z-30 md:border-b-0"
      >
        <div className="mx-auto flex w-full max-w-6xl items-start justify-between gap-3 px-4 py-4">
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            <div className="flex items-center gap-2">
              {/* As in the app (D-163, D-238): tapped, the name plays, and when another version is
                  live the page reloads to get it. Not a link: the Dashboard and the house are the
                  ways around. */}
              <button
                type="button"
                className={`${LOGO_BOX} cursor-pointer`}
                aria-label={`FlipGloss ${s.title}`}
                onClick={() => {
                  setLogoTaps((n) => n + 1);
                  void reloadIfNewVersion();
                }}
              >
                <LogoContent play={logoTaps > 0} playKey={String(logoTaps)} />
              </button>
              <span aria-hidden="true" className="text-sm font-semibold text-muted md:text-base">
                {s.title}
              </span>
            </div>
            {/* On every page, the live version and when it was deployed, under the logo (D-221). */}
            <LiveVersion />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {dashboardMatch ? (
              <button
                type="button"
                disabled
                aria-label={s.nav.dashboard}
                className={`${iconButton} cursor-default opacity-40`}
              >
                {TOP_BAR_ICONS.dashboard}
              </button>
            ) : (
              <Link
                to="/admin"
                aria-label={s.nav.dashboard}
                title={s.nav.dashboard}
                className={`${iconButton} hover:border-accent hover:text-accent`}
              >
                {TOP_BAR_ICONS.dashboard}
              </Link>
            )}
            {/* A full page load, so the app starts afresh outside the admin bundle. */}
            <Link
              to="/"
              reloadDocument
              aria-label={s.nav.home}
              title={s.nav.home}
              className={`${iconButton} hover:border-accent hover:text-accent`}
            >
              <HomeIcon />
            </Link>
            <button
              type="button"
              aria-expanded={menuOpen}
              aria-controls="admin-menu"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={s.nav.menu}
              className={`${iconButton} md:hidden ${menuOpen ? 'border-accent text-accent' : ''}`}
            >
              {TOP_BAR_ICONS.menu}
            </button>
          </div>
        </div>
      </header>
      <div
        className={`mx-auto flex w-full max-w-[1100px] flex-1 flex-col md:px-4 ${wide ? 'xl:max-w-[1800px]' : ''}`}
      >
        {menuOpen && (
          <div id="admin-menu" className="border-b border-border px-4 py-3 md:hidden">
            {nav}
          </div>
        )}
        <div className="flex flex-1 flex-col md:flex-row md:gap-6">
          {/* The menu stays in place while the page scrolls. */}
          <aside className="hidden w-56 shrink-0 py-4 md:sticky md:top-[var(--admin-top)] md:block md:max-h-[calc(100dvh-var(--admin-top))] md:self-start md:overflow-y-auto">
            {nav}
          </aside>
          <main id="main" className="min-w-0 flex-1 px-4 py-6 md:px-0">
            {/* A new page opens at its top (where "← Back to …" is, D-157); Back returns to where
              the page was left. */}
            <ScrollRestoration />
            <DailyLimitBanner />
            <Routes>
              <Route index element={<Dashboard />} />
              <Route path="terms" element={<TermsPage />} />
              <Route path="terms/new" element={<NewTermPage />} />
              <Route path="terms/:id" element={<TermEditorPage />} />
              <Route path="meanings" element={<MeaningsPage />} />
              <Route path="meanings/around/:termId" element={<ResolvePage />} />
              <Route path="quick-terms" element={<QuickTermsPage />} />
              <Route path="trash" element={<TrashPage />} />
              <Route path="topics" element={<TopicsPage />} />
              <Route path="languages" element={<LanguagesPage />} />
              <Route path="import" element={<ImportPage />} />
              <Route path="users" element={<UsersPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route path="usage" element={<UsagePage />} />
              <Route path="storage" element={<StoragePage />} />
              <Route path="performance" element={<PerformancePage />} />
              <Route path="backups" element={<BackupsPage />} />
              <Route path="learners" element={<LearnersPage />} />
              <Route path="logs" element={<LogsPage />} />
              <Route path="secrets" element={<SecretsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="*" element={<Dashboard />} />
            </Routes>
          </main>
        </div>
      </div>
    </div>
  );
}

/**
 * The free plan's daily database limit is used up (D-304): every page fails until 00:00 UTC, for
 * learners too. Said once, in red, above the page, while any query on it met the limit.
 */
function DailyLimitBanner() {
  const error = useDailyLimitError();
  if (!error) return null;
  return (
    <p
      role="alert"
      data-testid="daily-limit-banner"
      className="mb-4 rounded-[10px] border border-dontknow bg-[color-mix(in_srgb,var(--dontknow)_12%,transparent)] px-4 py-3 text-sm"
    >
      {s.common.dailyLimitBanner(dailyLimitKind(error), dailyLimitTime(error, undefined))}
    </p>
  );
}
