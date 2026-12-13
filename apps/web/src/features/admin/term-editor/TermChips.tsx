import { TERM_LIMITS } from '@myvocab/core';
import { useId } from 'react';
import { adminStrings as s } from '../../../strings-admin';
import { TermLink } from '../editor-shared';
import { TermPicker } from '../term-parts';
import { Badge } from '../ui';
import { bareInput, ChipBox, ltrText } from './fields';
import { sameText, type DraftTerm } from './term-draft';
import { Clearable } from '../../../components/ClearableField';

const removeButton = 'rounded px-1 text-muted hover:text-dontknow';

/**
 * Translations, or synonyms in the term's own language: real terms, each a box that opens its page
 * (↗, once it has one). The "Find a term" field suggests existing ones; Enter adds what is typed.
 */
export function TermChips({
  from,
  terms,
  lang,
  dir,
  addLabel,
  exclude,
  typed,
  onTyped,
  onAdd,
  onRemove,
  readOnly = false,
}: {
  /** The term being edited: the other term's page offers the way back to it. */
  from: { termId: string; text: string; lang: string };
  /** The terms of this language. */
  terms: DraftTerm[];
  lang: string;
  dir: 'ltr' | 'rtl';
  addLabel: string;
  /** Texts that can't be added besides the terms here (the term itself). */
  exclude: readonly string[];
  typed: string;
  onTyped: (value: string) => void;
  onAdd: (text: string) => Promise<boolean>;
  onRemove: (term: DraftTerm) => void;
  readOnly?: boolean;
}) {
  return (
    <ChipBox dir={dir}>
      {terms.map((t) => {
        const text = (
          <bdi lang={lang} dir={dir}>
            {t.text}
          </bdi>
        );
        return (
          <span
            key={t.termId ?? t.text}
            className="inline-flex items-center gap-1 rounded-[5px] border border-border bg-surface-2 px-2 py-0.5"
          >
            {t.termId ? (
              <TermLink
                from={from}
                termId={t.termId}
                label={s.editor.openTerm(t.text)}
                title={
                  t.isCard
                    ? s.editor.openTerm(t.text)
                    : `${s.editor.openTerm(t.text)} (${s.editor.termCardNo})`
                }
                className="hover:text-accent"
              >
                {text}{' '}
                <span aria-hidden="true" className="text-xs text-muted">
                  ↗
                </span>
              </TermLink>
            ) : (
              text
            )}
            {t.awaitingApproval && <Badge tone="hint">{s.terms.awaitingBadge}</Badge>}
            {!readOnly && (
              <button
                type="button"
                aria-label={s.editor.unlinkTerm(t.text)}
                title={s.editor.unlinkTerm(t.text)}
                onClick={() => onRemove(t)}
                className={removeButton}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      {!readOnly && terms.length < TERM_LIMITS.termsPerLanguageMax && (
        <TermPicker
          bare
          lang={lang}
          dir={dir}
          label={addLabel}
          exclude={[...terms.map((t) => t.text), ...exclude]}
          typed={typed}
          onTypedChange={onTyped}
          onAdd={onAdd}
        />
      )}
    </ChipBox>
  );
}

/** Other synonyms: plain words, not terms. Enter adds what is typed. */
export function WordList({
  words,
  onChange,
  lang,
  dir,
  label,
  placeholder,
  max,
  maxLength,
  typed,
  onTyped,
}: {
  words: string[];
  onChange: (next: string[]) => void;
  lang: string;
  dir: 'ltr' | 'rtl';
  label: string;
  placeholder: string;
  max: number;
  maxLength: number;
  typed: string;
  onTyped: (value: string) => void;
}) {
  const id = useId();
  return (
    <ChipBox dir={dir}>
      {words.map((word, i) => (
        <span key={`${i}-${word}`} className="inline-flex items-center gap-0.5 px-1 py-0.5">
          <bdi lang={lang} dir={dir}>
            {word}
          </bdi>
          <button
            type="button"
            aria-label={s.editor.removeEntry(word)}
            title={s.editor.removeEntry(word)}
            onClick={() => onChange(words.filter((_, at) => at !== i))}
            className={removeButton}
          >
            ×
          </button>
        </span>
      ))}
      {words.length < max && (
        <div className="min-w-52 flex-1">
          <Clearable quiet>
            <input
              id={id}
              type="text"
              autoComplete="off"
              aria-label={s.editor.addTo(label)}
              placeholder={ltrText(placeholder)}
              lang={lang}
              dir={dir}
              value={typed}
              maxLength={maxLength}
              onChange={(e) => onTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                const word = typed.trim();
                if (!word) return;
                if (!words.some((w) => sameText(w, word))) onChange([...words, word]);
                onTyped('');
              }}
              className={bareInput}
            />
          </Clearable>
        </div>
      )}
    </ChipBox>
  );
}
