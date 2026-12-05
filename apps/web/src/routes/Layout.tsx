import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { AppVersion } from '../components/AppVersion';
import { backState } from '../components/BackLink';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { SoundSwitch } from '../components/SoundSwitch';
import { SameWidth } from '../components/SameWidth';
import { HomeIcon, LogoMark } from '../components/Icons';
import { reloadIfNewVersion } from '../lib/app-update';
import { UserMenu } from '../components/UserMenu';
import { startGoogleSignIn, useHome, useSession } from '../lib/session';
import { strings } from '../strings';
import { en } from '../strings.en';
import { he } from '../strings.he';

/** Header, maintenance banner and footer around the regular pages (PRD §9.7). */
export function Layout() {
  const session = useSession();
  const location = useLocation();
  const onHome = location.pathname === '/';
  const meta = useHome();
  const maintenance = meta.data?.maintenance;
  // The footer's links say which page they were opened from, for "← Back to …" (D-157).
  const pageNames: Record<string, string> = {
    '/': strings.nav.home,
    '/known': strings.nav.knownTerms,
    '/saved': strings.nav.savedCards,
    '/account': strings.nav.account,
    '/privacy': strings.nav.privacy,
    '/licenses': strings.nav.licenses,
  };
  const here = pageNames[location.pathname];

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-surface focus:p-2"
      >
        {strings.nav.skipToContent}
      </a>
      {maintenance?.enabled && (
        <div role="status" className="bg-hint px-4 py-2 text-center text-sm text-[#1c1407]">
          {maintenance.message || strings.nav.maintenance}
        </div>
      )}
      {/* On Home the language switch and sign-in sit on the right in every language, Hebrew too
          (D-123): mirrored back on right-to-left pages. */}
      <header
        className={`mx-auto flex w-full max-w-6xl items-center justify-between px-4 py-4 ${onHome ? 'rtl:flex-row-reverse' : ''}`}
      >
        {/* On Home, logo, name and version read left to right in every language (D-127); the
            version sits under the logo, on its left edge (D-169). */}
        <div className={`flex flex-col items-start gap-0.5 ${onHome ? 'rtl:items-end' : ''}`}>
          <Link
            to="/"
            // One word for screen readers too: the name's two halves are separate pieces of text.
            aria-label={strings.app.name}
            // Home as usual; when another version is live, the app reloads to get it (D-163). Not
            // for a click that opens a new tab or window: that one loads fresh anyway.
            onClick={(e) => {
              if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey)
                void reloadIfNewVersion();
            }}
            // On Home, a little smaller on the smallest phones, to fit the language switch (D-083).
            className={`flex items-center gap-2.5 font-bold tracking-tight ${onHome ? 'text-lg min-[360px]:text-xl rtl:flex-row-reverse' : 'text-xl'}`}
          >
            <LogoMark className={onHome ? 'h-7 w-7 min-[360px]:h-8 min-[360px]:w-8' : 'h-8 w-8'} />
            {/* On Home, the name plays once per visit (D-146): "Flip" turns over like a card while
                "Gloss" shines like lipgloss and sparkles. Keyed by the visit, so it plays again on
                each return to Home. The sparkles are decorative. */}
            <span
              // Always "FlipGloss", left to right, also on Hebrew pages.
              dir="ltr"
              key={onHome ? location.key : 'logo'}
              className={onHome ? 'logo-name is-playing' : 'logo-name'}
            >
              <span className="logo-flip">Flip</span>
              <span className="logo-gloss text-accent">
                Gloss
                <span className="logo-spark logo-spark--1" aria-hidden="true">
                  ✦
                </span>
                <span className="logo-spark logo-spark--2" aria-hidden="true">
                  ✦
                </span>
              </span>
            </span>
          </Link>
          {onHome && <AppVersion />}
        </div>
        <nav
          className={`flex items-center text-sm ${onHome ? 'gap-2 rtl:flex-row-reverse sm:gap-3' : 'gap-3'}`}
        >
          {!onHome && (
            // Every page other than the start page offers a way back to it: a house (D-086).
            <Link
              to="/"
              aria-label={strings.nav.home}
              title={strings.nav.home}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-muted hover:text-text"
            >
              <HomeIcon />
            </Link>
          )}
          {onHome && (
            <>
              <SoundSwitch />
              <LanguageSwitch />
            </>
          )}
          {session.user ? (
            <>
              {session.user.role === 'admin' && (
                // Full-page navigation so Cloudflare Access can intercept it (PRD §13.4).
                <a
                  href="/admin"
                  className="hidden min-h-11 items-center rounded-[10px] border border-border px-3 text-muted hover:border-accent hover:text-text sm:flex"
                >
                  {strings.nav.admin}
                </a>
              )}
              <NavLink
                to="/known"
                className={({ isActive }) =>
                  `hidden min-h-11 items-center rounded-[10px] border px-3 hover:border-accent hover:text-text sm:flex ${isActive ? 'border-accent text-text' : 'border-border text-muted'}`
                }
              >
                {strings.nav.knownTerms}
              </NavLink>
              <UserMenu user={session.user} alignRight={onHome} />
            </>
          ) : (
            !session.loading && (
              <button
                type="button"
                onClick={startGoogleSignIn}
                aria-label={strings.nav.signIn}
                className="min-h-11 rounded-[10px] border border-border px-3 py-2 hover:border-accent"
              >
                {onHome ? (
                  // Shorter on phones, to leave room for the language switch (D-083). As wide as
                  // the longer of the two languages, so the switch beside it doesn't move (D-127).
                  <>
                    <span className="sm:hidden">
                      <SameWidth
                        shown={strings.nav.signInShort}
                        others={[en.nav.signInShort, he.nav.signInShort]}
                      />
                    </span>
                    <span className="hidden sm:inline">
                      <SameWidth
                        shown={strings.nav.signIn}
                        others={[en.nav.signIn, he.nav.signIn]}
                      />
                    </span>
                  </>
                ) : (
                  strings.nav.signIn
                )}
              </button>
            )
          )}
        </nav>
      </header>
      <Outlet />
      {/* A new page opens at its top (where "← Back to …" is, D-157); Back returns to where the
          page was left. */}
      <ScrollRestoration />
      <footer className="mx-auto mt-auto flex w-full max-w-6xl gap-4 px-4 py-6 text-sm text-muted">
        <Link
          to="/privacy"
          state={here ? backState(here, location.pathname) : undefined}
          className="hover:text-text"
        >
          {strings.nav.privacy}
        </Link>
        {/* An app page, not the raw file: an installed app has no browser Back (D-160). */}
        <Link
          to="/licenses"
          state={here ? backState(here, location.pathname) : undefined}
          className="hover:text-text"
        >
          {strings.nav.licenses}
        </Link>
      </footer>
    </div>
  );
}
