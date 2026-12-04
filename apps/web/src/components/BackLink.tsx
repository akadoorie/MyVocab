import { useLocation, useNavigate } from 'react-router';

/**
 * "← Back to X" (D-157): a page opened from another page by a link on it (not a menu) shows the
 * way back to that page. The link hands the page its name (in the UI language) and path through
 * the history entry; opened any other way (a typed address, a reload, a menu), there is none.
 */
export type BackFrom = { label: string; path: string };

/** The `state` for a link: the page it is on. */
export const backState = (label: string, path: string): { back: BackFrom } => ({
  back: { label, path },
});

/** The page this one was opened from by a link, if it was. */
export function useBackFrom(): BackFrom | null {
  const state = useLocation().state as { back?: BackFrom } | null;
  return state?.back ?? null;
}

/**
 * The button: it goes back the way the browser's Back does, so the page comes back as it was left
 * (its filters, its page, where it was scrolled to). The arrow points to the start of the line.
 */
export function BackLink({ text, className = '' }: { text: string; className?: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className={`w-fit cursor-pointer text-start text-accent ${className}`}
      onClick={() => void navigate(-1)}
    >
      <span aria-hidden="true" className="inline-block rtl:-scale-x-100">
        ←
      </span>{' '}
      {text}
    </button>
  );
}
