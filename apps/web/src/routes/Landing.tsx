import type { HomeResponse } from '@myvocab/contracts';
import type { StartChoices } from '@myvocab/core';
import { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { StartCard } from '../features/setup/StartCard';
import { useAutoReload } from '../lib/auto-reload';
import { checkForUpdateDaily } from '../lib/app-update';
import { DEFAULT_IDLE_EXIT_MINUTES } from '../features/practice/useIdle';
import { startGoogleSignIn, useHome, useSession } from '../lib/session';
import { strings } from '../strings';
import { ButtonGuide } from './ButtonGuide';
import { HERO_TITLE_CLASS, HeroTitle } from './HeroTitle';
import { ButtonText } from '../components/ButtonText';
import { SameHeight } from '../components/SameHeight';
import { en } from '../strings.en';
import { he } from '../strings.he';

/** Each language with its direction, for the invisible copies that keep the size (D-201). */
const LANGUAGES = [
  { lang: 'en', dir: 'ltr', s: en },
  { lang: 'he', dir: 'rtl', s: he },
] as const;
const SUBTITLE_CLASS = 'mt-1 text-xl font-semibold md:text-3xl';

/**
 * Landing page (PRD FR-L1): hero, "How it works" and the start card. It never shows real
 * vocabulary (PRD §9.7).
 */
export function Landing() {
  const session = useSession();
  const location = useLocation();
  // One request for the whole page (PRD §12.1); asked again each time the page opens, since the
  // counts change after a practice.
  const meta = useHome({ refetchOnMount: 'always' });
  const idleMinutes = meta.data?.idleExitMinutes ?? DEFAULT_IDLE_EXIT_MINUTES;
  const retry = useAutoReload(meta.isError ? 'failed' : meta.data ? 'ok' : 'loading');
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
  const [signInNotice, setSignInNotice] = useState<string | null>(() =>
    signin === 'refused'
      ? strings.auth.signInRefused
      : signin === 'error'
        ? strings.auth.signInFailed
        : null,
  );
  // Remembered for this visit: the address is cleaned right away, but the guest toast stays quiet.
  const [backFromSignIn] = useState(signin !== null);
  useEffect(() => {
    if (signin) setParams({}, { replace: true });
  }, [signin, setParams]);

  return (
    <main
      id="main"
      className="mx-auto grid w-full max-w-6xl flex-1 gap-6 px-4 pb-10 md:grid-cols-2 md:items-start md:gap-8 md:pt-8 lg:gap-12"
    >
      {signInNotice && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[16px] border border-[rgba(250,204,21,0.45)] bg-[rgba(250,204,21,0.08)] px-4 py-3 md:col-span-2"
        >
          <span aria-hidden="true" className="pt-0.5 text-hint">
            ⓘ
          </span>
          <p className="flex-1 text-text">{signInNotice}</p>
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
      <div className="flex flex-col gap-6">
        <div className="@container">
          {/* As tall as the tallest language's title and line under it, so switching the language
              doesn't move the banner, the Start button or the card (D-201). */}
          <SameHeight
            shown={
              <>
                <HeroTitle text={strings.landing.heroTitle} />
                {strings.landing.heroSubtitle && (
                  <p className={`${SUBTITLE_CLASS} text-[#ffb38a]`}>
                    {strings.landing.heroSubtitle}
                  </p>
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
          {meta.data && (
            <RegisteredUsers home={meta.data} isAdmin={session.user?.role === 'admin'} />
          )}
        </div>
        {session.isGuest && !session.loading && (
          // A light runs round the frame two or three times, then the frame keeps a soft glow (D-033).
          <p className="glass sign-in-glow px-4 py-3 text-sm text-muted">
            <SameHeight
              as="span"
              shown={
                <>
                  <button
                    type="button"
                    onClick={startGoogleSignIn}
                    className="font-semibold text-accent underline underline-offset-2 hover:text-text"
                  >
                    {strings.landing.guestBannerLink}
                  </button>
                  {strings.landing.guestBannerRest}
                </>
              }
              others={LANGUAGES.map(({ lang, dir, s }) => ({
                lang,
                dir,
                node: (
                  <>
                    <span className="font-semibold underline">{s.landing.guestBannerLink}</span>
                    {s.landing.guestBannerRest}
                  </>
                ),
              }))}
            />
          </p>
        )}
        <section aria-labelledby="how-title" className="hidden md:block">
          <h2 id="how-title" className="mb-3 text-[#ffc56b] text-lg font-semibold">
            {strings.landing.howItWorks}
          </h2>
          <SameHeight
            shown={<HowSteps s={strings} idleMinutes={idleMinutes} />}
            others={LANGUAGES.map(({ lang, dir, s }) => ({
              lang,
              dir,
              node: <HowSteps s={s} idleMinutes={idleMinutes} />,
            }))}
          />
          <ButtonGuide isGuest={session.isGuest} headingId="buttons-title" />
        </section>
      </div>

      <div>
        {meta.data && !session.loading ? (
          <StartCard
            key={session.isGuest ? 'guest' : 'user'}
            meta={meta.data}
            session={session}
            initialSelection={initialSelection}
            quiet={backFromSignIn}
          />
        ) : meta.isError && retry !== 'waiting' ? (
          // The settings didn't load: the page reloads itself a few times first (D-092).
          <p role="alert" className="text-dontknow">
            {retry === 'retrying' ? strings.setup.genericRetrying : strings.setup.genericError}
          </p>
        ) : (
          <div className="glass h-96 animate-pulse" aria-busy="true" />
        )}
      </div>

      <section aria-labelledby="how-title-m" className="md:hidden">
        <h2 id="how-title-m" className="mb-3 text-[#ffc56b] text-lg font-semibold">
          {strings.landing.howItWorks}
        </h2>
        <SameHeight
          shown={<HowSteps s={strings} idleMinutes={idleMinutes} compact />}
          others={LANGUAGES.map(({ lang, dir, s }) => ({
            lang,
            dir,
            node: <HowSteps s={s} idleMinutes={idleMinutes} compact />,
          }))}
        />
        <ButtonGuide isGuest={session.isGuest} headingId="buttons-title-m" />
      </section>
    </main>
  );
}

/**
 * "How it works": the steps and the idle note in one language (`compact`: the phone's plain list).
 * Laid with the other languages' copies, so the button guide under it stays put (D-201).
 */
function HowSteps({
  s,
  idleMinutes,
  compact = false,
}: {
  s: typeof strings;
  idleMinutes: number;
  compact?: boolean;
}) {
  return (
    <>
      {compact ? (
        <ol className="list-inside list-decimal space-y-2">
          {s.landing.steps.map((step) => (
            <li key={step}>
              <ButtonText text={step} s={s} />
            </li>
          ))}
        </ol>
      ) : (
        <ol className="space-y-3">
          {s.landing.steps.map((step, i) => (
            <li key={step} className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#3e2d7e] to-[#251a50] text-sm font-bold text-[#c4b5ff] shadow-[0_0_16px_rgba(109,76,255,0.35)]">
                {i + 1}
              </span>
              <span className="pt-0.5">
                <ButtonText text={step} s={s} />
              </span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-3 text-sm text-muted">{s.landing.idleNote(idleMinutes)}</p>
    </>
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
