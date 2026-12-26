import type { AdminLanguage, AdminTerm, AdminTopicName } from '@myvocab/contracts';
import { TERM_LIMITS } from '@myvocab/core';
import { adminStrings as s } from '../../../strings-admin';
import { EditorLinks } from '../editor-shared';
import { IdBadge } from '../ui';
import { PopPanel } from './fields';
import type { TermDraft } from './term-draft';
import { Clearable } from '../../../components/ClearableField';

/** The links, what is unsaved, the page's one Save, and the ⋯ menu (D-242). */
export function SaveBar({
  term,
  compact = false,
  unsaved,
  saving,
  justSaved,
  onSave,
  onDiscard,
  onTrash,
}: {
  term: AdminTerm;
  /** "Fix this card" in a practice (D-281): no links and no ⋯ menu. */
  compact?: boolean;
  unsaved: number;
  saving: boolean;
  justSaved: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onTrash: () => void;
}) {
  const item = 'rounded-[5px] px-2.5 py-2 text-start hover:bg-surface';
  const idle = unsaved === 0 || saving;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
      {!compact && <EditorLinks />}
      <span className="ms-auto flex flex-wrap items-center gap-2.5">
        <span role="status" className="text-sm">
          <span className="text-hint" data-testid="unsaved-count">
            {unsaved > 0 ? s.editor.unsavedChanges(unsaved) : ''}
          </span>
          {justSaved && unsaved === 0 && <span className="text-know">{s.editor.saved}</span>}
        </span>
        <button
          type="button"
          disabled={idle}
          onClick={onDiscard}
          className="min-h-9 rounded-md border border-border px-3.5 enabled:hover:border-accent disabled:opacity-40"
        >
          {s.editor.discard}
        </button>
        <button
          type="button"
          disabled={idle}
          onClick={onSave}
          title={s.editor.saveKeys}
          aria-keyshortcuts="Control+S"
          className="min-h-9 rounded-md bg-accent-strong px-4 font-semibold text-[var(--on-color)] disabled:opacity-40"
        >
          {saving ? s.common.saving : s.common.save}
        </button>
        {!compact && (
          <PopPanel label={s.editor.more} trigger={<span aria-hidden="true">⋯</span>} align="end">
            {(close) => (
              <>
                <p className="px-2.5 py-1.5 text-muted">
                  {s.editor.version(term.version)}
                  {term.savedCount > 0 && (
                    <>
                      <br />
                      {s.editor.savedBy(term.savedCount)}
                    </>
                  )}
                </p>
                <hr className="my-1.5 border-border" />
                <button
                  type="button"
                  className={`${item} text-dontknow`}
                  onClick={() => {
                    close();
                    onTrash();
                  }}
                >
                  {s.editor.deleteTerm}
                </button>
              </>
            )}
          </PopPanel>
        )}
      </span>
    </div>
  );
}

function Switch({
  label,
  tip,
  checked,
  onChange,
  dim = false,
}: {
  label: string;
  tip: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  /** It has no effect for now. */
  dim?: boolean;
}) {
  return (
    <label
      title={tip}
      className={`inline-flex min-h-9 cursor-pointer items-center gap-2 ${dim ? 'opacity-60' : ''}`}
    >
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="relative h-5 w-[2.125rem] cursor-pointer appearance-none rounded-full border border-muted bg-surface-2 after:absolute after:top-0.5 after:left-0.5 after:h-3.5 after:w-3.5 after:rounded-full after:bg-muted after:transition-transform checked:border-accent-strong checked:bg-accent-strong checked:after:translate-x-3.5 checked:after:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:after:transition-none"
      />
      {label}
    </label>
  );
}

/**
 * The term itself: its text, language, Card, Sample set and topics, in one row. `textOnly`: its
 * text and language alone ("Fix this card", D-281).
 */
export function TermHeader({
  termId,
  draft,
  own,
  topics,
  textOnly = false,
  approved = false,
  onEdit,
}: {
  termId: string;
  draft: TermDraft;
  own: AdminLanguage;
  topics: AdminTopicName[];
  textOnly?: boolean;
  /** Just approved: "✓ Approved" after the topics, until the next edit (not a toast over Save). */
  approved?: boolean;
  onEdit: (change: Partial<TermDraft>) => void;
}) {
  const chosen = topics.filter((t) => draft.topicIds.includes(t.id));
  const setTopic = (id: number, on: boolean) =>
    onEdit({
      topicIds: on
        ? [...draft.topicIds, id].sort((a, b) => a - b)
        : draft.topicIds.filter((t) => t !== id),
    });
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pb-3">
      <span className="flex min-w-0 items-center gap-2.5">
        <Clearable quiet beside className="min-w-0 max-w-full">
          {/* A field cuts off what rises above its line: the line is 1.6 tall, not text-3xl's 1.2, so
              Arabic marks stacked over a tall letter (the sukun on ش, a fatha on a shadda) show. */}
          <input
            data-field="text"
            type="text"
            autoComplete="off"
            aria-label={s.editor.text}
            lang={own.code}
            dir={own.dir}
            value={draft.text}
            maxLength={TERM_LIMITS.textMax}
            onChange={(e) => onEdit({ text: e.target.value })}
            className="-ms-2 field-sizing-content max-w-full min-w-32 rounded-md border border-transparent bg-transparent px-2 text-2xl font-semibold tracking-tight outline-none! hover:bg-surface-2 focus:border-accent focus:bg-surface-2 leading-[1.6] md:text-3xl"
          />
        </Clearable>
        <span className="text-muted" title={s.editor.languageFixed}>
          {own.name}
        </span>
      </span>
      {!textOnly && (
        <>
          <Switch
            label={s.editor.card}
            tip={s.editor.cardTip}
            checked={draft.isCard}
            onChange={(isCard) => onEdit({ isCard })}
          />
          <Switch
            label={s.editor.sampleSet}
            tip={s.editor.sampleSetTip}
            checked={draft.inSampleSet}
            onChange={(inSampleSet) => onEdit({ inSampleSet })}
            dim={!draft.isCard}
          />
          <span
            role="group"
            aria-label={s.editor.topics}
            className="flex flex-wrap items-center gap-1.5"
          >
            <span className="text-muted" aria-hidden="true">
              {s.editor.topics}
            </span>
            {chosen.map((t) => (
              <span
                key={t.id}
                className="inline-flex items-center gap-1 rounded-[5px] border border-border bg-surface-2 px-2 py-0.5"
              >
                {t.name}
                <button
                  type="button"
                  aria-label={s.editor.removeTopic(t.name)}
                  title={s.editor.removeTopic(t.name)}
                  onClick={() => setTopic(t.id, false)}
                  className="rounded px-1 text-muted hover:text-dontknow"
                >
                  ×
                </button>
              </span>
            ))}
            <PopPanel label={s.editor.addTopic} trigger={<span aria-hidden="true">+</span>}>
              {() =>
                topics.map((t) => (
                  <label
                    key={t.id}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-[5px] px-2.5 py-2 hover:bg-surface ${t.isActive ? '' : 'text-muted'}`}
                  >
                    <input
                      type="checkbox"
                      checked={draft.topicIds.includes(t.id)}
                      onChange={(e) => setTopic(t.id, e.target.checked)}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    {t.name}
                  </label>
                ))
              }
            </PopPanel>
          </span>
          {/* Always there, so a screen reader announces it when it fills in. */}
          <span role="status" className="text-sm font-semibold text-know" data-testid="approved">
            {approved && (
              <>
                <span aria-hidden="true">✓ </span>
                {s.editor.approved}
              </>
            )}
          </span>
          {/* The term's id on a line of its own under the title; wide screens only. */}
          <span className="hidden basis-full md:flex">
            <IdBadge id={termId} nowrap />
          </span>
        </>
      )}
    </div>
  );
}
