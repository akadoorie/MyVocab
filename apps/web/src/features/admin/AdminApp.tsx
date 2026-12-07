import { useCallback, useState, type CSSProperties } from 'react';
import { NavLink, Route, Routes, ScrollRestoration, useMatch } from 'react-router';
import { useSession } from '../../lib/session';
import { adminStrings as s } from '../../strings-admin';
import { AuditPage } from './AuditPage';
import { TopicsPage, LanguagesPage } from './CatalogPages';
import { Dashboard, LiveVersion } from './Dashboard';
import { ImportPage } from './ImportPage';
import { BackupsPage } from './BackupsPage';
import { LearnersPage } from './LearnersPage';
import { SettingsPage } from './SettingsPage';
import { TrashPage } from './TrashPage';
import { NewTermPage } from './NewTermPage';
import { TermEditorPage } from './TermEditor';
import { TermsPage } from './TermsPage';
import { Loading } from './ui';
import { UsagePage } from './UsagePage';
import { UsersPage } from './UsersPage';

const NAV = [
  { to: '/admin', label: s.nav.dashboard, end: true },
  { to: '/admin/terms', label: s.nav.terms },
  { to: '/admin/topics', label: s.nav.topics },
  { to: '/admin/languages', label: s.nav.languages },
  { to: '/admin/import', label: s.nav.import },
  { to: '/admin/users', label: s.nav.users },
  { to: '/admin/learners', label: s.nav.learners },
  { to: '/admin/usage', label: s.nav.usage },
  { to: '/admin/backups', label: s.nav.backups },
  { to: '/admin/audit', label: s.nav.audit },
  // Trash sits near the end, just before Settings (D-075).
  { to: '/admin/trash', label: s.nav.trash },
  { to: '/admin/settings', label: s.nav.settings },
];

/**
 * The admin area (PRD §7, §9.7), lazy-loaded so learners never download it. Showing it only to
 * admins is cosmetic: every /api/admin call is checked by both locks on the server.
 */
export function AdminApp() {
  const session = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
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
  const wide = editorMatch !== null && editorMatch.params.id !== 'new';

  if (session.loading) return <Loading />;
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
    `flex min-h-11 items-center rounded-[10px] px-3 ${isActive ? 'bg-surface-2 text-text' : 'text-muted hover:text-text'}`;
  const nav = (
    <nav aria-label={s.title} className="flex flex-col gap-1">
      {NAV.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end ?? false}
          className={link}
          onClick={() => setMenuOpen(false)}
        >
          {item.label}
        </NavLink>
      ))}
      <a
        href="/api/admin/docs"
        target="_blank"
        rel="noopener"
        className="flex min-h-11 items-center rounded-[10px] px-3 text-muted hover:text-text"
      >
        {s.nav.docs} <span aria-hidden="true">&nbsp;↗</span>
      </a>
    </nav>
  );

  return (
    <div
      className={`mx-auto flex min-h-dvh w-full max-w-[1100px] flex-col md:px-4 ${wide ? 'xl:max-w-[1800px]' : ''}`}
      style={{ '--admin-top': `${topBarHeight}px` } as CSSProperties}
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-surface focus:p-2"
      >
        Skip to content
      </a>
      {/* One top bar on every screen (D-077): the title, and "← Home" top right as in a practice. */}
      <header
        ref={topBar}
        className="page-bg flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:sticky md:top-0 md:z-30 md:border-b-0 md:pt-6 md:pr-0 md:pb-2 md:pl-3"
      >
        <div className="flex flex-col gap-0.5">
          <span className="font-semibold whitespace-nowrap md:text-lg">
            Flip<span className="text-accent">Gloss</span> · {s.title}
          </span>
          {/* On the Dashboard, the live version and when it was deployed, under the name. */}
          {dashboardMatch && <LiveVersion />}
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/"
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-[10px] border border-border px-3 text-sm font-medium text-text transition-colors hover:border-accent hover:text-accent md:text-base"
          >
            <span aria-hidden="true">←</span> {s.nav.home}
          </a>
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="admin-menu"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={s.nav.menu}
            className="min-h-11 rounded-[10px] border border-border px-3 whitespace-nowrap md:hidden"
          >
            {s.nav.menuShort}
          </button>
        </div>
      </header>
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
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="terms/new" element={<NewTermPage />} />
            <Route path="terms/:id" element={<TermEditorPage />} />
            <Route path="trash" element={<TrashPage />} />
            <Route path="topics" element={<TopicsPage />} />
            <Route path="languages" element={<LanguagesPage />} />
            <Route path="import" element={<ImportPage />} />
            <Route path="users" element={<UsersPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="usage" element={<UsagePage />} />
            <Route path="backups" element={<BackupsPage />} />
            <Route path="learners" element={<LearnersPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="*" element={<Dashboard />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
