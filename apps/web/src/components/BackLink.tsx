import { useLocation, useNavigate } from 'react-router';
import { strings } from '../strings';

/**
 * "← Back to X" (D-157): a page opened from another page by a link on it (not a menu) shows the
 * way back to that page. The link hands the page that page's name and path through the history
 * entry; opened any other way (a typed address, a reload, a menu), there is none.
 */
export type BackFrom = { label: string; path: string };

/** A site page, named by its key in `strings.nav`, so its name follows the UI language (D-263). */
export type SitePage = 'home' | 'knownTerms' | 'savedCards' | 'account' | 'privacy' | 'licenses';

/** What the history entry holds: a site page's key, or a fixed name (the English-only admin area). */
type BackState = { path: string } & ({ page: SitePage } | { label: string });

/** The `state` for a link on an admin page: the page it is on, by name. */
export const backState = (label: string, path: string): { back: BackState } => ({
  back: { label, path },
});

/**
 * The `state` for a link on a site page: the page it is on, by key, so "← Back to …" names it in
 * the language shown now, also after a language switch on the new page (D-263).
 */
export const sitePageBackState = (page: SitePage, path: string): { back: BackState } => ({
  back: { page, path },
});

/** The page this one was opened from by a link, if it was, named in the current UI language. */
export function useBackFrom(): BackFrom | null {
  const state = useLocation().state as { back?: BackState } | null;
  const back = state?.back;
  if (!back) return null;
  return { path: back.path, label: 'page' in back ? strings.nav[back.page] : back.label };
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
