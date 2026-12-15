import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { strings } from '../strings';

const loadSheet = () => import('../features/admin/QuickTermSheet');
const QuickTermSheet = lazy(async () => ({ default: (await loadSheet()).QuickTermSheet }));

/**
 * The admins' "+" key on the Home page (D-274): a quick term in a few taps. Fixed at the bottom
 * right corner, in Hebrew too, so nothing on the page moves. The panel is its own chunk; it is
 * fetched as soon as the key shows, so a tap opens it at once.
 */
export function QuickTermKey() {
  const [params, setParams] = useSearchParams();
  // Back from Cloudflare's admin sign-in, which the panel sent the page to (admin-api.ts): open.
  const [open, setOpen] = useState(() => params.get('quickTerm') === 'open');
  const keyboard = useRef<HTMLInputElement>(null);
  useEffect(() => {
    void loadSheet();
  }, []);
  useEffect(() => {
    if (params.has('quickTerm')) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('quickTerm');
          return next;
        },
        { replace: true },
      );
    }
  }, [params, setParams]);

  return (
    <>
      <button
        type="button"
        aria-label={strings.landing.quickTerm}
        aria-haspopup="dialog"
        onClick={() => {
          // iPhones raise the keyboard only for a focus inside the tap itself: this field takes it
          // now, and the panel's term field takes it over as it opens.
          keyboard.current?.focus();
          setOpen(true);
        }}
        data-quick-term-key=""
        className="fixed right-5 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-40 grid h-14 w-14 place-items-center rounded-full bg-accent text-3xl leading-none text-white shadow-[var(--card-shadow)] transition-transform active:scale-95"
      >
        <span aria-hidden="true">+</span>
      </button>
      <input
        ref={keyboard}
        aria-hidden="true"
        tabIndex={-1}
        className="pointer-events-none fixed top-0 left-0 h-px w-px opacity-0"
      />
      {open && (
        <Suspense fallback={null}>
          <QuickTermSheet onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
