import type { ReactNode } from 'react';
import { useToast } from '../../components/Toast';
import { adminStrings as s } from '../../strings-admin';
import { RefreshIcon } from '../../components/Icons';
import { useRetryOnReturn } from '../../lib/retry-on-return';
import { dailyLimitTime, isDailyLimit } from '../../lib/daily-limit';

/** Small shared building blocks of the admin pages. */

export const inputClass =
  'min-h-11 w-full rounded-[10px] border border-border bg-surface-2 px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-accent';

export const ghostButton =
  'min-h-11 rounded-[10px] border border-border px-3 text-sm hover:border-accent disabled:opacity-40';

/**
 * Read a list again on demand (Logs, Audit log). On phones a round ↻ that turns while it reads;
 * from `sm` up the word, as before. The button's name is the word in both.
 */
export function RefreshButton({
  label,
  busy,
  disabled = false,
  onClick,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-busy={busy}
      className={`${ghostButton} grid min-w-11 place-items-center max-sm:rounded-full max-sm:px-0`}
      disabled={disabled || busy}
      onClick={onClick}
    >
      <span className="sm:hidden">
        <RefreshIcon className={`h-5 w-5 ${busy ? 'motion-safe:animate-spin' : ''}`} />
      </span>
      <span className="max-sm:hidden" aria-hidden="true">
        {busy ? s.common.loading : label}
      </span>
    </button>
  );
}

export function PageTitle({ children }: { children: ReactNode }) {
  return <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{children}</h1>;
}

export function Loading() {
  return (
    <p className="py-8 text-center text-muted" aria-busy="true">
      {s.common.loading}
    </p>
  );
}

export function ErrorState({ error, onRetry }: { error?: unknown; onRetry: () => void }) {
  // Also tried again when the app comes back to the front or back online (no refresh on a phone's
  // home-screen app).
  useRetryOnReturn(true, onRetry);
  return (
    <div role="alert" className="py-8 text-center">
      {/* The daily database limit says when it works again (D-304). */}
      <p className="text-dontknow">
        {isDailyLimit(error)
          ? s.common.dailyLimit(dailyLimitTime(error, undefined))
          : s.common.loadFailed}
      </p>
      <button type="button" className="mt-2 text-accent" onClick={onRetry}>
        {s.common.retry}
      </button>
    </div>
  );
}

export function Badge({
  children,
  tone = 'muted',
}: {
  children: ReactNode;
  tone?: 'muted' | 'accent' | 'know' | 'dontknow' | 'hint';
}) {
  const tones = {
    muted: 'border-border text-muted',
    accent: 'border-accent text-accent',
    know: 'border-know text-know',
    dontknow: 'border-dontknow text-dontknow',
    hint: 'border-hint text-hint',
  };
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs whitespace-nowrap ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Field({
  id,
  label,
  children,
  className = '',
}: {
  id: string;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

export function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * A UUID, small, grey and copyable (PRD §7): the id in monospace with a ⧉ button that copies it
 * and confirms with a toast. Always shown in full; on a narrow screen it wraps instead of being cut.
 */
export function IdBadge({
  id,
  nowrap = false,
  shortOnPhone = false,
}: {
  id: string;
  nowrap?: boolean;
  /** On a phone, only its first part ("1f8c1ea9-…"), for room; ⧉ still copies all of it. */
  shortOnPhone?: boolean;
}) {
  const toast = useToast();
  return (
    <span className="inline-flex max-w-full items-center gap-1 font-mono text-xs text-muted">
      {/* nowrap: kept on one line (a table column), otherwise it breaks anywhere to fit. */}
      <span className={nowrap ? 'whitespace-nowrap' : 'min-w-0 break-all'} translate="no">
        {shortOnPhone ? (
          <>
            <span data-id-short title={id} className="md:hidden">
              {`${id.split('-')[0]}-…`}
            </span>
            <span data-id-full className="max-md:hidden">
              {id}
            </span>
          </>
        ) : (
          id
        )}
      </span>
      <button
        type="button"
        aria-label={s.id.copy(id)}
        title={s.id.copy(id)}
        className="rounded px-1 hover:text-text focus-visible:ring-2 focus-visible:ring-accent"
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          void navigator.clipboard?.writeText(id).then(
            () => toast.show({ message: s.id.copied }),
            () => undefined,
          );
        }}
      >
        <span aria-hidden="true">⧉</span>
      </button>
    </span>
  );
}

/**
 * Copies a text field's text to the clipboard, exactly as stored (a hint keeps its ** marks, so
 * pasting it into a hint keeps the bold), and says so briefly. Nothing when the clipboard refuses.
 */
export function useCopyText() {
  const toast = useToast();
  return (text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => toast.show({ message: s.list.copied }),
      () => undefined,
    );
}
