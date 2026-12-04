import type { AdminLanguage, AdminMeaning, AdminTerm } from '@myvocab/contracts';
import { Fragment, type ReactNode } from 'react';
import { adminStrings as s } from '../../strings-admin';
import { languagesFor } from './term-parts';

/** What a collapsed section's row says about its content (D-150), from what is saved. */

const GLOSS_CLIP = 60;
const TOPICS_SHOWN = 3;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Parts joined with " · ". */
function joined(parts: ReactNode[]): ReactNode {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && ' · '}
      {part}
    </Fragment>
  ));
}

/** Texts of one language, comma-separated, each isolated for its direction. */
function texts(list: readonly string[], lang: string, dir: 'ltr' | 'rtl'): ReactNode {
  return list.map((t, i) => (
    <Fragment key={`${i}-${t}`}>
      {i > 0 && ', '}
      <bdi lang={lang} dir={dir}>
        {t}
      </bdi>
    </Fragment>
  ));
}

/** Term details: the text, Card, Sample set and the topics. */
export function termDetailsSummary(term: AdminTerm, dir: 'ltr' | 'rtl'): ReactNode {
  const shown = term.topics.slice(0, TOPICS_SHOWN);
  const more = term.topics.length - shown.length;
  return joined([
    <bdi key="text" lang={term.lang} dir={dir}>
      {term.text}
    </bdi>,
    term.isCard ? s.editor.summaryCardYes : s.editor.summaryCardNo,
    ...(term.inSampleSet ? [s.editor.summarySampleSet] : []),
    ...(shown.length > 0
      ? [
          `${s.editor.summaryTopics} ${shown.join(', ')}${more > 0 ? ` ${s.editor.summaryMore(more)}` : ''}`,
        ]
      : []),
  ]);
}

/**
 * A meaning: per other language its translations and the start of its gloss; the term's own
 * language: its synonyms and gloss, and how many hints and other synonyms; "Also used by N".
 */
export function meaningSummary(
  term: AdminTerm,
  meaning: AdminMeaning,
  languages: AdminLanguage[],
): ReactNode {
  const parts: ReactNode[] = [];
  for (const l of languagesFor(term.lang, languages)) {
    const isOwn = l.code === term.lang;
    const list = meaning.terms.filter((t) => t.lang === l.code).map((t) => t.text);
    const gloss = meaning.glosses[l.code];
    if (list.length === 0 && !gloss) continue;
    // The quote marks stay outside the gloss, so a right-to-left gloss doesn't move them.
    const quoted = gloss ? (
      <>
        “
        <bdi lang={l.code} dir={l.dir}>
          {clip(gloss, GLOSS_CLIP)}
        </bdi>
        ”
      </>
    ) : null;
    if (isOwn) {
      // The own language: its gloss, then its synonyms (other terms of the same language).
      if (quoted)
        parts.push(
          <Fragment key={`${l.code}-gloss`}>
            {l.name}: {quoted}
          </Fragment>,
        );
      if (list.length > 0)
        parts.push(
          <Fragment key={`${l.code}-synonyms`}>
            {s.editor.summarySynonyms(l.name)} {texts(list, l.code, l.dir)}
          </Fragment>,
        );
      continue;
    }
    parts.push(
      <Fragment key={l.code}>
        {l.name}: {list.length > 0 && <>{texts(list, l.code, l.dir)} — </>}
        {quoted ?? s.editor.summaryNoGloss}
      </Fragment>,
    );
  }
  if (meaning.hints.length > 0) parts.push(s.editor.summaryHints(meaning.hints.length));
  if (meaning.otherSynonyms.length > 0)
    parts.push(s.editor.summaryOtherSynonyms(meaning.otherSynonyms.length));
  if (meaning.terms.length > 0) parts.push(s.editor.summaryAlsoUsedBy(meaning.terms.length));
  return parts.length > 0 ? joined(parts) : s.editor.summaryEmptyMeaning;
}

/** Literally: per other language its entries, or "same as the translation"; "—" when empty. */
export function literalSummary(term: AdminTerm, languages: AdminLanguage[]): ReactNode {
  const parts: ReactNode[] = [];
  for (const l of languages) {
    if (l.code === term.lang) continue;
    if (term.literalSameAsTranslation.includes(l.code)) {
      parts.push(`${l.name}: ${s.editor.summarySameAsTranslation}`);
      continue;
    }
    const entries = term.literal[l.code] ?? [];
    if (entries.length > 0)
      parts.push(
        <Fragment key={l.code}>
          {l.name}: {texts(entries, l.code, l.dir)}
        </Fragment>,
      );
  }
  return parts.length > 0 ? joined(parts) : s.editor.summaryNoLiteral;
}

/** Which section a warning points at: a meaning (by index), Literally, or Term details. */
export function warningSection(path: string): 'details' | 'literal' | number {
  const meaning = /^meanings\[(\d+)\]/.exec(path);
  if (meaning) return Number(meaning[1]);
  if (path.startsWith('literal')) return 'literal';
  return 'details';
}
