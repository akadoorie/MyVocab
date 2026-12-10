import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router';
import { useUnlockSound } from '../lib/audio';
import { useButtonSounds } from '../lib/cues';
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
  // Sounds wake on the first tap (iPhones), and every button and link sounds (D-207).
  useUnlockSound();
  useButtonSounds();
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
  const guest = !session.loading && !session.user;
  const house = useRef<HTMLAnchorElement>(null);
  // The logo tapped on a page other than Home: its name plays there, again on each tap (D-238).
  const [logoTap, setLogoTap] = useState({ page: '', count: 0 });
  const logoPlays = onHome || logoTap.page === location.key;

  return (
    <div className="site-page flex min-h-dvh flex-col">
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
      {/* The same bar on every page and in every language, so nothing in it moves from page to page
          (D-236): the logo on the left, the buttons on the right, Hebrew too (D-123), mirrored back
          on right-to-left pages. Other pages only add the house, in the space between. The version
          sits under the logo, so the logo and the buttons line up at the top. */}
      <header className="mx-auto flex w-full max-w-6xl items-start justify-between px-4 py-4 rtl:flex-row-reverse">
        {/* Logo, name and version read left to right in every language (D-127); the version sits
            under the logo, on its left edge (D-169). */}
        <div className="flex flex-col items-start gap-0.5 rtl:items-end">
          <Link
            to="/"
            // One word for screen readers too: the name's two halves are separate pieces of text.
            aria-label={strings.app.name}
            // Tapped, its own sound with the animation it replays (D-208).
            data-sound="logo"
            // With the house beside it, the logo stays on the page: it plays, and when another
            // version is live the page reloads to get it (D-163, D-238). Without the house it goes
            // Home, as the only way there. Not for a click that opens a new tab or window: that one
            // loads fresh anyway.
            onClick={(e) => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              const stays = house.current && getComputedStyle(house.current).display !== 'none';
              if (!stays) return void reloadIfNewVersion();
              e.preventDefault();
              setLogoTap(({ count }) => ({ page: location.key, count: count + 1 }));
              void reloadIfNewVersion(undefined, () => window.location.reload());
            }}
            // As tall as the buttons on the right (44 px, D-196); the mark and the gap follow the
            // name's size, so the logo keeps its proportions. On phones, as large as fits
            // beside the sound, language and sign-in buttons: 28, 32, 36 or 40 px (D-083).
            className="flex h-11 items-center gap-[0.5em] text-[17.5px] leading-none font-bold tracking-tight min-[360px]:text-[20px] min-[375px]:text-[22.5px] min-[390px]:text-[25px] sm:text-[27.5px] rtl:flex-row-reverse"
          >
            <LogoMark className="h-[1.6em] w-[1.6em] shrink-0" />
            {/* On Home, the name plays once per visit (D-146): "Flip" turns over like a card while
                "Gloss" shines like lipgloss and sparkles. Keyed by the visit, so it plays again on
                each return to Home; elsewhere on a tap (D-238). The sparkles are decorative. */}
            <span
              // Always "FlipGloss", left to right, also on Hebrew pages.
              dir="ltr"
              key={onHome ? location.key : logoPlays ? `tap-${logoTap.count}` : 'logo'}
              className={logoPlays ? 'logo-name is-playing' : 'logo-name'}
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
                <span className="logo-spark logo-spark--3" aria-hidden="true">
                  ✦
                </span>
              </span>
            </span>
          </Link>
          <AppVersion />
        </div>
        {/* On most phones the house, sound and language buttons share the room between the logo and
            the avatar equally: 44px each, with the same gap around each (D-237). */}
        <nav
          className={`flex items-center text-sm rtl:flex-row-reverse sm:gap-3 ${guest ? 'gap-2' : 'gap-[7px] min-[400px]:gap-2'}`}
        >
          {!onHome && (
            // Every page other than the start page offers a way back to it: a house (D-086). It
            // takes the free space beside the logo, so nothing else moves (D-236). Where there is
            // none (the narrowest phones; a guest's phone, whose Sign-in is wider), the logo is the
            // way Home.
            <Link
              ref={house}
              to="/"
              aria-label={strings.nav.home}
              title={strings.nav.home}
              className={`hidden min-h-11 min-w-11 shrink-0 items-center justify-center rounded-[10px] border border-border text-muted hover:border-accent hover:text-text sm:flex ${guest ? '' : 'min-[360px]:flex'}`}
            >
              <HomeIcon />
            </Link>
          )}
          <SoundSwitch />
          <LanguageSwitch />
          {session.user ? (
            <>
              {session.user.role === 'admin' && (
                // Full-page navigation so Cloudflare Access can intercept it (PRD §13.4).
                <a
                  href="/admin"
                  className="hidden min-h-11 items-center rounded-[10px] border border-border px-3 text-muted hover:border-accent hover:text-text md:flex"
                >
                  <SameWidth shown={strings.nav.admin} others={[en.nav.admin, he.nav.admin]} />
                </a>
              )}
              <NavLink
                to="/known"
                className={({ isActive }) =>
                  `hidden min-h-11 items-center rounded-[10px] border px-3 hover:border-accent hover:text-text sm:flex ${isActive ? 'border-accent text-text' : 'border-border text-muted'}`
                }
              >
                <SameWidth
                  shown={strings.nav.knownTerms}
                  others={[en.nav.knownTerms, he.nav.knownTerms]}
                />
              </NavLink>
              <UserMenu user={session.user} />
            </>
          ) : (
            !session.loading && (
              <button
                type="button"
                onClick={startGoogleSignIn}
                aria-label={strings.nav.signIn}
                className="min-h-11 rounded-[10px] border border-border px-3 py-2 hover:border-accent"
              >
                {/* Shorter on phones, to leave room for the language switch (D-083). As wide as the
                    longer of the two languages, so the switch beside it doesn't move (D-127). */}
                <span className="sm:hidden">
                  <SameWidth
                    shown={strings.nav.signInShort}
                    others={[en.nav.signInShort, he.nav.signInShort]}
                  />
                </span>
                <span className="hidden sm:inline">
                  <SameWidth shown={strings.nav.signIn} others={[en.nav.signIn, he.nav.signIn]} />
                </span>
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
