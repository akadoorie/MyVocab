import { QUICK_TERM_NOTE_MAX, type QuickTerm, type QuickTermList } from '@myvocab/contracts';
import { TERM_LIMITS } from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Clearable } from '../../components/ClearableField';
import { adminStrings as s } from '../../strings-admin';
import { AccessExpiredError, adminApi, errorMessage, QUICK_TERM_SIGN_IN } from './admin-api';
import { ghostButton, inputClass } from './ui';

/** The language last chosen for a quick term, kept on this device. */
export const QUICK_TERM_LANG_KEY = 'myvocab.quickTermLang';

export const QUICK_TERMS_QUERY = ['admin', 'quickTerms'] as const;

function keptLang(): string | null {
  try {
    return window.localStorage.getItem(QUICK_TERM_LANG_KEY);
  } catch {
    return null;
  }
}

/**
 * The quick-term form (D-274), on the Home page's panel and the Quick terms page: language chips
 * (the last one stays chosen), the term, an optional note and ➤. Enter in either field adds; both
 * fields then empty and the focus goes back to the term, so the keyboard stays up for the next one.
 */
export function QuickTermForm({
  focusFirst = false,
  onAdded,
}: {
  /** The term field takes the focus as the form appears (the keyboard comes up on a phone). */
  focusFirst?: boolean;
  onAdded?: (added: QuickTerm) => void;
}) {
  const queryClient = useQueryClient();
  const languages = useQuery({
    queryKey: ['admin', 'languages'],
    queryFn: adminApi.languages,
    // An expired admin sign-in shows at once (asking again would get the same answer).
    retry: (count, e) => !(e instanceof AccessExpiredError) && count < 1,
  });
  const ordered = [...(languages.data?.languages ?? [])].sort(
    (a, b) => Number(b.isActive) - Number(a.isActive) || a.sortOrder - b.sortOrder,
  );
  const [chosen, setChosen] = useState<string | null>(keptLang);
  const lang = ordered.find((l) => l.code === chosen) ?? ordered[0];
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const textId = useId();
  const noteId = useId();

  useEffect(() => {
    if (focusFirst && lang) textRef.current?.focus();
  }, [focusFirst, lang]);

  const choose = (code: string) => {
    setChosen(code);
    try {
      window.localStorage.setItem(QUICK_TERM_LANG_KEY, code);
    } catch {
      // Private mode: chosen for this visit only.
    }
    textRef.current?.focus();
  };

  async function add() {
    if (!lang || !text.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const added = await adminApi.addQuickTerm({
        lang: lang.code,
        text,
        ...(note.trim() ? { note } : {}),
      });
      const before = queryClient.getQueryData<QuickTermList>(QUICK_TERMS_QUERY);
      if (before) {
        queryClient.setQueryData<QuickTermList>(QUICK_TERMS_QUERY, {
          quickTerms: [added, ...before.quickTerms],
        });
      }
      void queryClient.invalidateQueries({ queryKey: QUICK_TERMS_QUERY });
      setText('');
      setNote('');
      onAdded?.(added);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      textRef.current?.focus();
    }
  }

  if (!lang) {
    return languages.isError ? (
      <LoadError error={languages.error} onRetry={() => void languages.refetch()} />
    ) : null;
  }
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <div role="radiogroup" aria-label={s.quickTerms.language} className="flex flex-wrap gap-2">
        {ordered.map((l) => {
          const on = l.code === lang.code;
          return (
            <button
              key={l.code}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => choose(l.code)}
              className={`min-h-9 rounded-full border px-3 text-sm transition-colors ${
                on
                  ? 'border-accent bg-accent/15 text-text'
                  : 'border-border text-muted hover:text-text'
              }`}
            >
              {l.name}
            </button>
          );
        })}
      </div>
      <label htmlFor={textId} className="sr-only">
        {s.quickTerms.text}
      </label>
      <Clearable label={s.quickTerms.text}>
        <input
          ref={textRef}
          id={textId}
          lang={lang.code}
          dir={lang.dir}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={TERM_LIMITS.textMax}
          placeholder={s.quickTerms.textPlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="send"
          aria-invalid={error !== null}
          aria-describedby={error !== null ? errorId : undefined}
          className={inputClass}
        />
      </Clearable>
      <div className="flex items-center gap-2">
        <label htmlFor={noteId} className="sr-only">
          {s.quickTerms.note}
        </label>
        <Clearable label={s.quickTerms.note} className="min-w-0 flex-1">
          <input
            id={noteId}
            dir="auto"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={QUICK_TERM_NOTE_MAX}
            placeholder={s.quickTerms.note}
            autoComplete="off"
            enterKeyHint="send"
            // Full size (16px): an iPhone zooms the page in on a smaller field.
            className={inputClass}
          />
        </Clearable>
        <button
          type="submit"
          aria-label={busy ? s.quickTerms.adding : s.quickTerms.add}
          disabled={busy || !text.trim()}
          className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-[10px] bg-accent text-lg font-semibold text-white disabled:opacity-40"
        >
          {/* Points to where the text goes: forward in the page's direction. */}
          <span aria-hidden="true" className="rtl:-scale-x-100">
            ➤
          </span>
        </button>
      </div>
      {error !== null && (
        <p id={errorId} role="alert" className="text-sm text-dontknow">
          {errorMessage(error, s.common.genericError)}
        </p>
      )}
    </form>
  );
}

/**
 * The form can't show: the admin sign-in (Cloudflare Access) expired, so the page is on its way to
 * it (or, tried a minute ago, offers it again), or FlipGloss couldn't be reached. The keyboard,
 * raised by the "+" tap, goes down, so the message isn't hidden under it.
 */
function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  useEffect(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, []);
  if (error instanceof AccessExpiredError) {
    return (
      <div role="alert" className="flex flex-col gap-2 text-sm">
        <p className="font-semibold">{s.quickTerms.accessExpired}</p>
        {error.signingIn ? (
          <p className="text-muted">{s.quickTerms.signingIn}</p>
        ) : (
          <>
            <p className="text-muted">{s.quickTerms.signInHint}</p>
            {/* A full page load, so Cloudflare can ask for the code. */}
            <a
              href={QUICK_TERM_SIGN_IN}
              className={`${ghostButton} grid self-start place-items-center`}
            >
              {s.quickTerms.signInAgain}
            </a>
          </>
        )}
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-col gap-2 text-sm">
      <p className="text-dontknow">{s.quickTerms.unreachable}</p>
      <button type="button" className={`${ghostButton} self-start`} onClick={onRetry}>
        {s.common.retry}
      </button>
    </div>
  );
}
