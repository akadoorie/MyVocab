import { useState, useSyncExternalStore } from 'react';
import { readFlag, writeFlag } from '../lib/storage';
import { strings } from '../strings';
import { SameText } from './SameText';

/** Set once a practice reaches its summary: the hint waits for that (D-265). */
export const PRACTICE_DONE_KEY = 'myvocab.practiceDone';
const DISMISSED_KEY = 'myvocab.installHintDismissed';

/** Chrome's install offer (Android): kept from page load, since it may come before Home draws. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    listeners.forEach((l) => l());
  });
}
function useOffer() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => offer,
    () => null,
  );
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
function isInstalled(): boolean {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}
function isPhone(): boolean {
  return window.matchMedia?.('(pointer: coarse) and (max-width: 767px)').matches === true;
}

/**
 * On a phone, after the first finished practice: "Add FlipGloss to your Home Screen" (D-265). On
 * Android the button opens the browser's own install dialog; an iPhone allows no such button, so
 * "How?" shows the steps. Never when already installed; ✕ hides it for good.
 */
export function InstallHint() {
  const installOffer = useOffer();
  const [ios] = useState(isIos);
  const [shown, setShown] = useState(
    () =>
      isPhone() &&
      !isInstalled() &&
      readFlag('local', PRACTICE_DONE_KEY) &&
      !readFlag('local', DISMISSED_KEY),
  );
  const [steps, setSteps] = useState(false);
  if (!shown || (!ios && !installOffer)) return null;

  const dismiss = () => {
    writeFlag('local', DISMISSED_KEY);
    setShown(false);
  };
  const install = async () => {
    if (!installOffer) return;
    await installOffer.prompt();
    if ((await installOffer.userChoice).outcome === 'accepted') setShown(false);
  };

  return (
    <aside
      aria-label={strings.install.label}
      className="install-hint rounded-[14px] border border-border bg-[rgba(255,255,255,0.04)] px-3 py-2.5 md:hidden"
    >
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="install-hint__icon">
          <PhoneIcon />
        </span>
        <p className="flex-1 text-[0.9375rem] leading-snug text-text">
          <SameText of={(s) => s.install.text} />
        </p>
        <button
          type="button"
          className="install-hint__action"
          aria-expanded={ios ? steps : undefined}
          onClick={ios ? () => setSteps((v) => !v) : () => void install()}
        >
          {ios ? strings.install.how : strings.install.install}
        </button>
        <button
          type="button"
          aria-label={strings.auth.dismiss}
          onClick={dismiss}
          className="-me-1 flex min-h-9 min-w-9 items-center justify-center rounded-full text-muted hover:text-text"
        >
          ✕
        </button>
      </div>
      {ios && steps && (
        <ol className="mt-2 grid gap-1.5 border-t border-border pt-2 text-[0.9375rem] text-muted">
          <li className="flex items-center gap-2">
            <span className="install-hint__step">1</span>
            <span>
              {strings.install.step1}{' '}
              <span aria-hidden="true" className="install-hint__glyph">
                <ShareIcon />
              </span>
            </span>
          </li>
          <li className="flex items-center gap-2">
            <span className="install-hint__step">2</span>
            <span>{strings.install.step2}</span>
          </li>
        </ol>
      )}
    </aside>
  );
}

function PhoneIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M12 8v6m-3-3h6" strokeLinecap="round" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M12 3v12M8 7l4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7 11H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1" />
    </svg>
  );
}
