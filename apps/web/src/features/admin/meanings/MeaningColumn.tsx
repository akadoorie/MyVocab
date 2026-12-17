import type { AdminLanguage } from '@myvocab/contracts';
import { useId } from 'react';
import { adminStrings as s } from '../../../strings-admin';
import { TermPicker } from '../term-parts';
import { PopPanel } from '../term-editor/fields';
import { IdBadge } from '../ui';
import {
  canUnmerge,
  linksIn,
  live,
  type DraftMeaning,
  type ListName,
  type ResolveDraft,
} from './resolve-draft';

const s2 = s.meanings;

/**
 * The languages every column shows, in one order: the active ones, and any other a meaning has a
 * term or gloss in. The same for each column, so their rows pair up across the page.
 */
export function languagesShown(
  d: ResolveDraft,
  languages: readonly AdminLanguage[],
): AdminLanguage[] {
  const used = new Set(
    d.meanings.flatMap((m) => [
      ...Object.keys(m.glosses),
      ...m.links.map((l) => d.terms[l.termId]?.lang ?? ''),
    ]),
  );
  return languages.filter((l) => l.isActive || used.has(l.code));
}

/**
 * The rows a column spans in the page's grid: its header, its ID, a gloss per language and the
 * terms of each language. Every column spans the same rows (subgrid), so a field sits level with the
 * same field of the meaning beside it, whatever is above it.
 */
export const rowsOf = (languages: readonly AdminLanguage[]) => 2 + 2 * languages.length;

/** "Map · מפה": the first term of each language, for a meaning's title and the menus. */
export function meaningName(d: ResolveDraft, m: DraftMeaning): string {
  const firsts: string[] = [];
  const seen = new Set<string>();
  for (const l of m.links) {
    const t = d.terms[l.termId];
    if (!t || seen.has(t.lang)) continue;
    seen.add(t.lang);
    firsts.push(`⁨${t.text}⁩`);
  }
  return firsts.join(' · ');
}

/**
 * One meaning of the Resolve page (D-288): its glosses, then its terms by language, each with its
 * hints and other synonyms in this meaning. A tap on a term or an entry opens its actions. It spans
 * the page grid's rows (`rowsOf`), one for each of its parts.
 */
export function MeaningColumn({
  draft,
  meaning,
  languages,
  flagged,
  onTerm,
  onEntry,
  onGloss,
  onAddTerm,
  onMerge,
  onUnmerge,
  focused = false,
}: {
  draft: ResolveDraft;
  meaning: DraftMeaning;
  /** The languages every column shows (`languagesShown`). */
  languages: readonly AdminLanguage[];
  /** A note is about it: outlined in yellow. */
  flagged: boolean;
  onTerm: (termId: string) => void;
  onEntry: (termId: string, list: ListName, index: number) => void;
  onGloss: (lang: string, text: string) => void;
  onAddTerm: (lang: string, text: string) => Promise<boolean>;
  onMerge: (into: string) => void;
  onUnmerge: () => void;
  /** Opened for this meaning (from the Meanings list): outlined. */
  focused?: boolean;
}) {
  const m = meaning;
  const baseId = useId();
  const span = { gridRow: `span ${rowsOf(languages)}` };
  // "Meaning A": each column is one meaning (its terms are listed under it, not repeated here).
  const header = (
    <h2 className="flex min-h-9 items-center font-semibold">{s2.meaning(m.letter)}</h2>
  );
  const idLine = (id: string) => (
    // At the column's start, and free to wrap: its copy button stays inside the frame.
    <div className="mb-1 flex items-baseline gap-1.5">
      <span className="text-xs text-muted">{s2.idLabel}</span>
      <IdBadge id={id} />
    </div>
  );

  if (m.merged) {
    return (
      <section
        id={`meaning-${m.key}`}
        data-testid={`meaning-${m.letter}`}
        aria-label={s2.meaning(m.letter)}
        style={span}
        className="self-start rounded-[10px] border border-dashed border-border px-3.5 pt-2.5 pb-3.5 opacity-60"
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{header}</div>
          {canUnmerge(draft, m.key) && (
            <button
              type="button"
              onClick={onUnmerge}
              aria-label={s2.unmerge}
              title={s2.unmerge}
              className="grid h-9 w-9 place-items-center rounded-md text-lg text-muted hover:bg-surface-2 hover:text-text"
            >
              ↶
            </button>
          )}
        </div>
        <p className="text-sm">
          {s2.mergedInto(draft.meanings.find((x) => x.key === m.merged!.into)!.letter)}
          {m.meaningId && <span className="text-muted"> · {s2.deletedOnSave}</span>}
        </p>
        {m.meaningId && <div className="mt-1">{idLine(m.meaningId)}</div>}
      </section>
    );
  }

  const others = live(draft).filter((x) => x.key !== m.key);
  return (
    <section
      id={`meaning-${m.key}`}
      data-testid={`meaning-${m.letter}`}
      aria-label={s2.meaning(m.letter)}
      style={span}
      className={`grid scroll-mt-24 grid-rows-subgrid gap-y-0 rounded-[10px] border bg-surface px-3.5 pt-2.5 pb-3.5 ${flagged ? 'border-hint/45' : 'border-transparent'} ${focused ? 'outline-2 outline-offset-2 outline-accent' : ''}`}
    >
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">{header}</div>
        {others.length > 0 && (
          <PopPanel label={s2.menu(m.letter)} trigger="⋯" align="end">
            {(close) => (
              <>
                <p className="px-2.5 py-1.5 text-xs text-muted">{s2.mergeInto}</p>
                {others.map((x) => (
                  <button
                    key={x.key}
                    type="button"
                    onClick={() => {
                      close();
                      onMerge(x.key);
                    }}
                    className="flex items-center gap-2 rounded-[5px] px-2.5 py-2 text-start hover:bg-surface"
                  >
                    <span className="grid h-5.5 w-5.5 place-items-center rounded-full bg-surface text-xs font-semibold">
                      {x.letter}
                    </span>
                    <span className="truncate">
                      {meaningName(draft, x) || s2.meaning(x.letter)}
                    </span>
                  </button>
                ))}
              </>
            )}
          </PopPanel>
        )}
      </div>
      <div>
        {m.meaningId && idLine(m.meaningId)}
        {m.links.length === 0 && <p className="mt-1 text-sm text-hint">{s2.noTermsLeft}</p>}
      </div>

      {languages.map((l) => (
        <div key={`gloss-${l.code}`} className="mt-2">
          <label htmlFor={`${baseId}-${l.code}`} className="text-xs text-muted">
            {s2.glossIn(l.name)}
          </label>
          <textarea
            id={`${baseId}-${l.code}`}
            lang={l.code}
            dir={l.dir}
            rows={1}
            value={m.glosses[l.code] ?? ''}
            placeholder={s2.glossPlaceholder}
            onChange={(e) => onGloss(l.code, e.target.value)}
            className="mt-0.5 field-sizing-content block min-h-9 w-full resize-none rounded-lg border border-border bg-surface-2 px-2.5 py-1.5 text-[0.9375rem] placeholder:text-[var(--text-placeholder)]"
          />
        </div>
      ))}

      {languages.map((l) => {
        const links = linksIn(draft, m, l.code);
        return (
          <div key={`terms-${l.code}`} className="mt-3">
            <p className="text-xs text-muted">{l.name}</p>
            <ul className="flex flex-col gap-1.5">
              {links.map((link) => {
                const t = draft.terms[link.termId]!;
                const empty = link.hints.length + link.otherSynonyms.length === 0;
                return (
                  <li key={link.termId} className="mt-1">
                    <button
                      type="button"
                      onClick={() => onTerm(link.termId)}
                      aria-haspopup="dialog"
                      className="inline-flex max-w-full items-center gap-1.5 rounded-[5px] border border-border bg-surface-2 px-2 py-0.5 hover:border-accent"
                    >
                      <bdi lang={t.lang} dir={l.dir} className="truncate">
                        {t.text}
                      </bdi>
                      <span className="text-[0.6875rem] text-muted">
                        {t.isCard ? s2.card : s2.cardNo}
                      </span>
                    </button>
                    <div className="ms-1 mt-1 border-s-2 border-border ps-2.5 text-[0.8125rem] text-muted">
                      {empty && <p>{s2.noHints}</p>}
                      {(['hints', 'otherSynonyms'] as const).map((list) =>
                        link[list].map((entry, i) => (
                          <button
                            key={`${list}-${i}`}
                            type="button"
                            onClick={() => onEntry(link.termId, list, i)}
                            aria-haspopup="dialog"
                            lang={t.lang}
                            dir={l.dir}
                            className="block w-full py-0.5 text-start hover:text-text"
                          >
                            {list === 'otherSynonyms' ? (
                              <>
                                <span className="text-muted" dir="ltr" lang="en">
                                  {s2.otherSynonymLead}
                                </span>
                                {entry}
                              </>
                            ) : (
                              entry
                            )}
                          </button>
                        )),
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-1.5">
              <TermPicker
                lang={l.code}
                dir={l.dir}
                label={s2.addTerm(l.name)}
                exclude={links.map((x) => draft.terms[x.termId]?.text ?? '')}
                placeholder={s2.findTerm}
                onAdd={onAddTerm.bind(null, l.code)}
              />
            </div>
          </div>
        );
      })}
    </section>
  );
}
