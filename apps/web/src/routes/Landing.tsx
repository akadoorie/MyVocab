import type { HomeResponse } from '@myvocab/contracts';
import { InstallHint } from '../components/InstallHint';
import type { StartChoices } from '@myvocab/core';
import { useEffect } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { sitePageBackState } from '../components/BackLink';
import { StartCard } from '../features/setup/StartCard';
import { useAutoReload } from '../lib/auto-reload';
import { checkForUpdateDaily } from '../lib/app-update';
import { useKeptState } from '../lib/kept-state';
import { failureText, isDailyLimit } from '../lib/daily-limit';
import { useRetryOnReturn } from '../lib/retry-on-return';
import { useHome, useSession } from '../lib/session';
import { strings } from '../strings';
import { DemoCard } from './DemoCard';
import { HERO_TITLE_CLASS, HeroTitle } from './HeroTitle';
import { QuickTermKey } from './QuickTermKey';
import { AfterEachCard, AfterEachRound, HowItWorks, SignInPanel } from './HowItWorks';
import { SameHeight } from '../components/SameHeight';
import { LANGUAGES } from '../components/SameText';

const SUBTITLE_CLASS = 'mt-1 text-xl font-semibold md:text-3xl';

/** Try again after the automatic reloads gave up: the same as a refresh (D-092). */
const reloadPage = () => window.location.reload();

const LINK =
  'grid min-h-12 place-items-center rounded-[10px] border border-border px-2 text-center text-[0.9375rem] transition-colors hover:border-accent';

/**
 * Landing page (PRD FR-L1): the title, a card and the start card, then how a practice works. A
 * guest's card is one to flip, above the settings; a learner's card holds the settings. On wider
 * screens the card is beside the title. It never shows real vocabulary (PRD §9.7).
 */
export function Landing() {
  const session = useSession();
  const location = useLocation();
  // One request for the whole page (PRD §12.1); asked again each time the page opens, since the
  // counts change after a practice.
  const meta = useHome({ refetchOnMount: 'always' });
  const ready = Boolean(meta.data) && !session.loading;
  const isGuest = ready && session.isGuest;
  // The daily database limit (D-304): reloading can't help before it resets, so no automatic
  // reloads; the page says when it works again.
  const limit = isDailyLimit(meta.error);
  const retry = useAutoReload(meta.isError && !limit ? 'failed' : meta.data ? 'ok' : 'loading');
  // An app on the home screen has no refresh: once the automatic reloads gave up, coming back to
  // the app or back online tries again, and so does the Try again button.
  useRetryOnReturn(retry === 'failed' || limit, reloadPage);
  // Once a day, when Home appears (opened, or back from the background): a newer version reloads
  // Home before anything is pressed (D-171).
  useEffect(() => {
    void checkForUpdateDaily();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkForUpdateDaily();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);
  const initialSelection = (location.state as { selection?: StartChoices } | null)?.selection;
  const [params, setParams] = useSearchParams();

  // Back from a failed Google sign-in: the server sends `?signin=refused` (this account may not
  // sign in) or `?signin=error` (anything else), never the reason (PRD FR-L56). The notice stays
  // until dismissed; the address is cleaned at once, so a refresh doesn't repeat it.
  const signin = params.get('signin');
  const [signInNotice, setSignInNotice] = useKeptState<'refused' | 'error' | null>(
    'home.signInNotice',
    signin === 'refused' || signin === 'error' ? signin : null,
  );
  // Remembered for this visit: the address is cleaned right away, but the guest toast stays quiet.
  const [backFromSignIn] = useKeptState('home.backFromSignIn', signin !== null);
  useEffect(() => {
    if (signin) setParams({}, { replace: true });
  }, [signin, setParams]);

  return (
    <main
      id="main"
      className="mx-auto grid w-full max-w-6xl flex-1 content-start gap-x-8 gap-y-5 px-4 pb-10 md:grid-cols-2 md:items-start md:gap-y-7 md:pt-8 lg:gap-x-16"
    >
      {signInNotice && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[16px] border border-[rgba(250,204,21,0.45)] bg-[rgba(250,204,21,0.08)] px-4 py-3 md:col-span-2"
        >
          <span aria-hidden="true" className="pt-0.5 text-hint">
            ⓘ
          </span>
          <p className="flex-1 text-text">
            {signInNotice === 'refused' ? strings.auth.signInRefused : strings.auth.signInFailed}
          </p>
          <button
            type="button"
            aria-label={strings.auth.dismiss}
            onClick={() => setSignInNotice(null)}
            className="-my-1 flex min-h-9 min-w-9 items-center justify-center rounded-full text-muted hover:text-text"
          >
            ✕
          </button>
        </div>
      )}
      <div className="@container">
        {/* As tall as the tallest language's title and line under it, so switching the language
              doesn't move the banner, the Start button or the card (D-201). */}
        <SameHeight
          shown={
            <>
              <HeroTitle text={strings.landing.heroTitle} />
              {strings.landing.heroSubtitle && (
                <p className={`${SUBTITLE_CLASS} text-[#ffb38a]`}>{strings.landing.heroSubtitle}</p>
              )}
            </>
          }
          others={LANGUAGES.map(({ lang, dir, s }) => ({
            lang,
            dir,
            node: (
              <>
                <p className={HERO_TITLE_CLASS}>{s.landing.heroTitle}</p>
                {s.landing.heroSubtitle && (
                  <p className={SUBTITLE_CLASS}>{s.landing.heroSubtitle}</p>
                )}
              </>
            ),
          }))}
        />
        {meta.data && <RegisteredUsers home={meta.data} isAdmin={session.user?.role === 'admin'} />}
      </div>

      {isGuest && (
        <div className="md:col-start-2 md:row-span-2">
          <DemoCard />
        </div>
      )}

      <div className={isGuest ? 'md:col-start-1' : 'md:col-start-2 md:row-span-2'}>
        {meta.data && ready ? (
          <StartCard
            key={session.isGuest ? 'guest' : 'user'}
            meta={meta.data}
            session={session}
            initialSelection={initialSelection}
            quiet={backFromSignIn}
          />
        ) : meta.isError && retry !== 'waiting' ? (
          // The settings didn't load: the page reloads itself a few times first (D-092).
          <div role="alert" className="text-dontknow">
            {retry === 'retrying' ? (
              strings.setup.genericRetrying
            ) : (
              <>
                <p>{failureText(meta.error, strings.setup.loadFailed)}</p>
                <button type="button" className="mt-2 text-accent" onClick={reloadPage}>
                  {strings.setup.retry}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="glass h-80 animate-pulse" aria-busy="true" />
        )}
        {ready && (
          <div className="mt-4 empty:hidden">
            <InstallHint />
          </div>
        )}
      </div>

      {meta.data && isGuest && (
        <div className="mt-4 grid gap-8 md:col-span-2 md:grid-cols-2 lg:grid-cols-3 lg:gap-12">
          {/* What the examples under it are (D-264). */}
          <h2 className="-mb-4 text-xl font-bold md:col-span-2 lg:col-span-3">
            {strings.landing.howItWorks}
          </h2>
          <AfterEachCard isGuest />
          <AfterEachRound />
          <div className="md:max-lg:col-span-2">
            <SignInPanel
              total={meta.data.counts.all}
              maxCards={Math.max(...meta.data.sizeOptions)}
            />
          </div>
        </div>
      )}

      {ready && !isGuest && (
        <div className="md:col-start-1">
          {/* The only way to these two pages, on every screen size (D-251). */}
          <nav aria-label={strings.landing.myCards} className="mb-5 grid grid-cols-2 gap-2">
            <Link to="/saved" state={sitePageBackState('home', '/')} className={LINK}>
              {strings.nav.savedCards}
            </Link>
            <Link to="/known" state={sitePageBackState('home', '/')} className={LINK}>
              {strings.nav.knownTerms}
            </Link>
          </nav>
          <HowItWorks />
        </div>
      )}
      {/* Admins only: a quick term in a few taps (D-274). */}
      {ready && session.user?.role === 'admin' && <QuickTermKey />}
    </main>
  );
}

/**
 * "Registered users: N" under the slogan, for everyone (D-036), from the home data; the server keeps
 * the count 30 minutes. Shown from the admin's threshold on (default 100); admins always see it (D-082).
 */
function RegisteredUsers({ home, isAdmin }: { home: HomeResponse; isAdmin: boolean }) {
  const { count, showFrom } = home.registeredUsers;
  if (!isAdmin && count < showFrom) return null;
  return (
    <p className="mt-2 text-sm text-muted" data-testid="registered-users">
      {strings.landing.registeredUsersLabel}{' '}
      <span className="text-hint">{count.toLocaleString('en-US')}</span>
    </p>
  );
}
