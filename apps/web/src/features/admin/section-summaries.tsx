import type { AdminLanguage, AdminMeaning, AdminTerm } from '@myvocab/contracts';
import { Fragment, type ReactNode } from 'react';
import { adminStrings as s } from '../../strings-admin';
import { glossShown, literalLanguageShown, type EditorView } from './editor-view';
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
 * A meaning, for the chosen card (D-153): the gloss it shows ("no gloss" on the gloss card, or for
 * a translation language that has terms but no gloss), and how many hints and other synonyms. Its terms aren't
 * listed: they are links under the row (D-151).
 */
export function meaningSummary(
  term: AdminTerm,
  meaning: AdminMeaning,
  languages: AdminLanguage[],
  view: EditorView,
  onCard: boolean,
): ReactNode {
  // Not on the chosen card yet (nothing in its language, D-154): nothing of it shows there.
  if (!onCard) return s.editor.summaryNotOnCard;
  const parts: ReactNode[] = [];
  for (const l of languagesFor(term.lang, languages)) {
    if (!glossShown(l.code, view)) continue;
    const isOwn = l.code === term.lang;
    const hasTerms = meaning.terms.some((t) => t.lang === l.code);
    const gloss = meaning.glosses[l.code];
    // The gloss card needs its gloss: "no gloss" says so; a translation language only once it has terms.
    if (!gloss && !isOwn && !hasTerms) continue;
    parts.push(
      <Fragment key={l.code}>
        {l.name}:{' '}
        {gloss ? (
          // The quote marks stay outside the gloss, so a right-to-left gloss doesn't move them.
          <>
            “
            <bdi lang={l.code} dir={l.dir}>
              {clip(gloss, GLOSS_CLIP)}
            </bdi>
            ”
          </>
        ) : (
          s.editor.summaryNoGloss
        )}
      </Fragment>,
    );
  }
  if (meaning.hints.length > 0) parts.push(s.editor.summaryHints(meaning.hints.length));
  if (meaning.otherSynonyms.length > 0)
    parts.push(s.editor.summaryOtherSynonyms(meaning.otherSynonyms.length));
  return parts.length > 0 ? joined(parts) : s.editor.summaryEmptyMeaning;
}

/** Literally, in the chosen language: its entries, or "same as the translation"; "—" when empty. */
export function literalSummary(
  term: AdminTerm,
  languages: AdminLanguage[],
  view: EditorView,
): ReactNode {
  const parts: ReactNode[] = [];
  for (const l of languages) {
    if (l.code === term.lang || !literalLanguageShown(l.code, view)) continue;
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
