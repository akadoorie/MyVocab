import type { AdminLanguage } from '@myvocab/contracts';
import { emphasizeHint, hasBoldMarks, TERM_LIMITS } from '@myvocab/core';
import { useId } from 'react';
import { Link } from 'react-router';
import { backState } from '../../../components/BackLink';
import { adminStrings as s } from '../../../strings-admin';
import { glossShown, type EditorView } from '../editor-view';
import { IdBadge, useCopyText } from '../ui';
import { LineTools, Row, TextField, ToolButton, ToolIcon } from './fields';
import { TermChips, WordList } from './TermChips';
import { TextList } from './TextList';
import type { DraftMeaning, DraftTerm } from './term-draft';

/** What a meaning not yet on the chosen card is: another card's words and gloss. */
export type MeaningAbout = {
  card: { lang: AdminLanguage; words: string[]; gloss: string };
};

/**
 * One meaning, always open (D-242). It shows the fields of the card in the chosen tab (D-153,
 * D-154), in two labelled parts: the chosen card's own (translations and gloss in its language),
 * and the term's own language, shown on every card (synonyms, hints), in every tab.
 */
export function MeaningCard({
  from,
  termText,
  meaning,
  index,
  count,
  own,
  target,
  about,
  onEdit,
  onAddTerm,
  onMove,
  onRemove,
  onRemoveTerm,
  resolveLink = true,
}: {
  from: { termId: string; text: string; lang: string };
  /** The term as typed: hints bold it. */
  termText: string;
  meaning: DraftMeaning;
  index: number;
  count: number;
  own: AdminLanguage;
  target: AdminLanguage;
  about: MeaningAbout | null;
  onEdit: (change: (m: DraftMeaning) => DraftMeaning) => void;
  /** Enter in a "Find a term" field; false keeps the text there. */
  onAddTerm: (lang: string, text: string) => Promise<boolean>;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  /** × on a translation or synonym: the page asks first when the term loses something (D-287). */
  onRemoveTerm: (term: DraftTerm) => void;
  /** "Resolve…" (D-288): not in "Fix this card", which keeps the practice open. */
  resolveLink?: boolean;
}) {
  const copy = useCopyText();
  const glossId = useId();
  const n = index + 1;
  const { key } = meaning;
  const view: EditorView = { own: own.code, view: target.code };
  const joined = meaning.source.kind === 'joined';
  const set = (change: Partial<DraftMeaning>) => onEdit((m) => ({ ...m, ...change }));

  const chips = (l: AdminLanguage, field: 'terms' | 'synonyms', label: string, tip: string) => (
    <Row field={`${key}:${field}`} label={label} tip={tip}>
      <TermChips
        from={from}
        terms={meaning.terms.filter((t) => t.lang === l.code)}
        lang={l.code}
        dir={l.dir}
        addLabel={s.editor.addTermLabel(label, l.name)}
        exclude={l.code === own.code ? [termText] : []}
        typed={meaning.typedTerms[l.code] ?? ''}
        onTyped={(value) =>
          onEdit((m) => ({ ...m, typedTerms: { ...m.typedTerms, [l.code]: value } }))
        }
        onAdd={(text) => onAddTerm(l.code, text)}
        onRemove={onRemoveTerm}
        readOnly={joined}
      />
    </Row>
  );
  const gloss = meaning.glosses[target.code] ?? '';
  const thisCard = target.code !== own.code || glossShown(target.code, view);
  const termMissing = (hint: string) =>
    hint.trim() && !hasBoldMarks(hint) && !emphasizeHint(hint, termText).some((part) => part.bold)
      ? s.list.termNotFound
      : null;

  return (
    <section
      data-id={key}
      data-testid={`meaning-${n}`}
      aria-label={s.editor.meaning(n)}
      className="relative rounded-[10px] bg-surface px-4 pt-2.5 pb-3"
    >
      <div className="mb-0.5 flex min-h-9 items-center gap-2.5">
        <h2
          aria-label={s.editor.meaning(n)}
          title={meaning.terms.length > 0 ? s.editor.alsoUsedByHelp : undefined}
          className="flex items-center gap-2.5 font-semibold"
        >
          <span className="grid h-6 w-6 place-items-center rounded-full bg-surface-2 text-[0.8125rem]">
            {n}
          </span>
          {meaning.source.kind === 'new' ? s.editor.newMeaning : s.editor.meaningWord}
        </h2>
        <span data-tools className="ms-auto flex items-center gap-0.5">
          {/* The meanings around this one, side by side (D-288): once the term is saved. */}
          {resolveLink && meaning.source.kind !== 'new' && from.termId && (
            <Link
              to={`/admin/meanings/around/${from.termId}`}
              state={backState(`“\u2068${from.text}\u2069”`, `/admin/terms/${from.termId}`)}
              title={s.meanings.resolveHelp}
              className="me-1 rounded-md px-2 py-1 text-sm text-accent hover:bg-surface-2"
            >
              {s.meanings.resolve}
            </Link>
          )}
          {count > 1 && (
            <>
              <ToolButton
                label={s.editor.moveUp(n)}
                disabled={index === 0}
                onClick={() => onMove(-1)}
              >
                <ToolIcon d="M12 19V5M6 11l6-6 6 6" />
              </ToolButton>
              <ToolButton
                label={s.editor.moveDown(n)}
                disabled={index === count - 1}
                onClick={() => onMove(1)}
              >
                <ToolIcon d="M12 5v14M6 13l6 6 6-6" />
              </ToolButton>
            </>
          )}
          <ToolButton danger label={s.editor.removeMeaningN(n)} onClick={onRemove}>
            <ToolIcon d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" />
          </ToolButton>
        </span>
      </div>
      {/* Its id, once saved, under "Meaning" (the number badge + gap before it); wide screens only. Not
          tucked under the header: its copy button keeps clear of "Resolve…" above it (target size). */}
      {meaning.source.kind !== 'new' && (
        <div className="mb-1 hidden ps-[2.125rem] md:flex">
          <IdBadge id={meaning.source.meaningId} nowrap />
        </div>
      )}

      {about && <About about={about} />}
      {joined && <p className="mb-1 text-sm text-hint">{s.editor.joinsOnSave}</p>}
      {thisCard && <PartLabel>{s.editor.partThisCard(target.name)}</PartLabel>}
      {target.code !== own.code &&
        chips(target, 'terms', s.editor.translations, s.editor.translationsTip(target.name))}
      {glossShown(target.code, view) && (
        <Row field={`${key}:gloss`} label={s.editor.glossLabel} labelFor={glossId}>
          {joined ? (
            <p id={glossId} lang={target.code} dir={target.dir} className="px-2.5 py-1.5">
              {gloss || '–'}
            </p>
          ) : (
            <div className="group/entry">
              <TextField
                id={glossId}
                value={gloss}
                onChange={(value) =>
                  onEdit((m) => ({ ...m, glosses: { ...m.glosses, [target.code]: value } }))
                }
                lang={target.code}
                dir={target.dir}
                placeholder={s.editor.glossHint}
                maxLength={TERM_LIMITS.glossMax}
                toolCount={1}
                tools={
                  gloss && (
                    <LineTools>
                      <ToolButton
                        label={s.editor.copyGloss(target.name)}
                        onClick={() => copy(gloss)}
                      >
                        <span aria-hidden="true">⧉</span>
                      </ToolButton>
                    </LineTools>
                  )
                }
              />
            </div>
          )}
        </Row>
      )}
      <PartLabel divided={thisCard}>{s.editor.partEveryCard(own.name)}</PartLabel>
      {chips(own, 'synonyms', s.editor.synonyms, s.editor.synonymsTip)}
      <Row field={`${key}:other`} label={s.editor.otherSynonyms} tip={s.editor.otherSynonymsTip}>
        <WordList
          words={meaning.otherSynonyms}
          onChange={(otherSynonyms) => set({ otherSynonyms })}
          lang={own.code}
          dir={own.dir}
          label={s.editor.otherSynonyms}
          placeholder={s.editor.otherSynonymPlaceholder}
          max={TERM_LIMITS.otherSynonyms.maxEntries}
          maxLength={TERM_LIMITS.otherSynonyms.entryMax}
          typed={meaning.typedOtherSynonym}
          onTyped={(typedOtherSynonym) => set({ typedOtherSynonym })}
        />
      </Row>
      <Row field={`${key}:hints`} label={s.editor.hints} tip={s.editor.hintsHelp}>
        <TextList
          label={s.editor.hints}
          entries={meaning.hints}
          onChange={(hints) => set({ hints })}
          lang={own.code}
          dir={own.dir}
          placeholder={s.editor.hintPlaceholder}
          max={TERM_LIMITS.hints.maxEntries}
          maxLength={TERM_LIMITS.hints.entryMax}
          typed={meaning.typedHint}
          onTyped={(typedHint) => set({ typedHint })}
          note={termMissing}
        />
      </Row>
    </section>
  );
}

/** The heading of one part of a meaning; `divided` puts a line above it, after the other part. */
function PartLabel({ divided = false, children }: { divided?: boolean; children: string }) {
  return (
    <h3
      className={`pb-0.5 text-[0.8125rem] font-semibold text-accent ${divided ? 'mt-2 border-t border-border pt-2.5' : 'pt-0.5'}`}
    >
      {children}
    </h3>
  );
}

/** Read only, under the meaning's title: what the meaning is, so the empty fields can be filled. */
function About({ about: { card } }: { about: MeaningAbout }) {
  const words = [card.words.join(', '), card.gloss].filter(Boolean).join(' – ');
  return (
    <div
      data-testid="meaning-about"
      className="mb-1 ms-[2.125rem] text-[0.8125rem] leading-snug text-muted"
    >
      {words && (
        <p>
          <span>{s.editor.aboutCard(card.lang.name)}</span>{' '}
          <bdi lang={card.lang.code} dir={card.lang.dir}>
            {words}
          </bdi>
        </p>
      )}
    </div>
  );
}
