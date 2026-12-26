import {
  topicSlugSchema,
  langCodeSchema,
  type AdminTopic,
  type AdminLanguage,
  type AdminLanguageList,
  type LanguageCreate,
} from '@myvocab/contracts';
import {
  CARD_LABEL_KEYS,
  DEFAULT_CARD_LABELS,
  isSupportedScript,
  type CardLabelKey,
} from '@myvocab/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HOME_QUERY_KEY } from '../../lib/session';
import { useId, useRef, useState } from 'react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { adminStrings as s } from '../../strings-admin';
import { adminApi, errorMessage } from './admin-api';
import { DirectionsGrid } from './DirectionsGrid';
import { LANGUAGE_PRESETS } from './language-presets';
import { Badge, ErrorState, Field, ghostButton, inputClass, Loading, PageTitle } from './ui';
import { useReorderAnimation } from './useReorderAnimation';
import { Clearable } from '../../components/ClearableField';

/**
 * A slug suggestion from a topic name: "Home & Garden" → "home-garden". Accents are dropped;
 * letters outside a–z (e.g. Hebrew) give nothing, so the admin types the slug themselves.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/g, '');
}

/** The Topics list's columns on desktop, shared by the headings and every row (D-061). */
const TOPIC_COLUMNS = 'md:grid-cols-[minmax(0,1fr)_14rem_4rem_7rem_9.5rem] md:gap-3';

/** A topic's names, slug and term count, as the Topics list shows them. */
function TopicName({ topic: c }: { topic: AdminTopic }) {
  return (
    <div className="w-full min-w-0">
      <p className="font-medium">{c.name}</p>
      {/* The Hebrew name on its own line, under the English (left-aligned as the page). */}
      {c.nameHe && (
        <p className="text-sm text-muted">
          <span dir="rtl" lang="he">
            {c.nameHe}
          </span>
        </p>
      )}
      <p className="text-xs text-muted">
        {c.slug} · {s.topics.terms(c.termCount)}
      </p>
    </div>
  );
}

/** `/admin/topics` (FR-A30). */
export function TopicsPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const ids = { slug: useId(), name: useId(), nameHe: useId(), slugNote: useId() };
  const list = useQuery({ queryKey: ['admin', 'topics'], queryFn: adminApi.topics });
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [nameHe, setNameHe] = useState('');
  /** True while the slug follows the name; the admin typing in the slug field takes it over. */
  const [slugAuto, setSlugAuto] = useState(true);
  const [editing, setEditing] = useState<{
    id: number;
    name: string;
    nameHe: string;
    slug: string;
  } | null>(null);
  const [deleting, setDeleting] = useState<AdminTopic | null>(null);

  const done = (message: string) => {
    toast.show({ message });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'topics'] });
    void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
  };
  const fail = (e: unknown) =>
    toast.show({ message: errorMessage(e, s.common.genericError), durationMs: 8000 });

  const create = useMutation({
    mutationFn: () =>
      adminApi.createTopic({ slug: slug.trim(), name: name.trim(), nameHe: nameHe.trim() }),
    onSuccess: () => {
      setSlug('');
      setName('');
      setNameHe('');
      setSlugAuto(true);
      done(s.topics.created);
    },
    onError: fail,
  });
  const update = useMutation({
    mutationFn: (v: {
      id: number;
      body: {
        slug?: string;
        name?: string;
        nameHe?: string;
        isActive?: boolean;
        excludesTopicId?: number | null;
      };
    }) => adminApi.patchTopic(v.id, v.body),
    onSuccess: () => {
      setEditing(null);
      done(s.topics.updated);
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: number) => adminApi.deleteTopic(id),
    onSuccess: () => {
      setDeleting(null);
      done(s.topics.deleted);
    },
    onError: (e) => {
      setDeleting(null);
      fail(e);
    },
  });
  const topics = list.data?.topics ?? [];
  // The built-in "Other" (the terms with no topic) is always last and has nothing to set (D-298).
  const ordered = topics.filter((c) => !c.builtin);
  const builtins = topics.filter((c) => c.builtin);
  // The list moves at once (rolled back if the server refuses), so the swap animates without a
  // wait (D-076).
  const reorder = useMutation({
    mutationFn: (order: number[]) => adminApi.reorderTopics(order),
    onMutate: (order: number[]) => {
      const previous = list.data;
      if (previous) {
        const byId = new Map(previous.topics.map((c) => [c.id, c]));
        queryClient.setQueryData(['admin', 'topics'], {
          ...previous,
          topics: [
            ...order.map((id) => byId.get(id)!),
            ...previous.topics.filter((c) => c.builtin),
          ],
        });
      }
      return { previous };
    },
    onSuccess: () => done(s.topics.updated),
    onError: (e, _order, context) => {
      if (context?.previous) queryClient.setQueryData(['admin', 'topics'], context.previous);
      fail(e);
    },
  });
  const listRef = useRef<HTMLUListElement>(null);
  const snapshotOrder = useReorderAnimation(listRef, topics.map((c) => c.id).join(','));

  const slugValue = slug.trim();
  const takenBy = topics.find((c) => c.slug === slugValue);
  const slugError = !slugValue
    ? null
    : !topicSlugSchema.safeParse(slugValue).success
      ? s.topics.slugInvalid
      : takenBy
        ? s.topics.slugTaken(takenBy.name)
        : null;
  const slugNote = name.trim() && !slugValue ? s.topics.slugNeeded : s.topics.slugHelp;
  const canAdd = !!slugValue && !!name.trim() && !slugError && !create.isPending;

  const move = (index: number, delta: number) => {
    const order = ordered.map((c) => c.id);
    const [id] = order.splice(index, 1);
    order.splice(index + delta, 0, id!);
    snapshotOrder(id!);
    reorder.mutate(order);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>{s.topics.title}</PageTitle>
      <form
        className="grid gap-3 rounded-[14px] border border-border bg-surface p-4 md:grid-cols-[1fr_1fr_1fr_auto] md:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          if (canAdd) create.mutate();
        }}
      >
        <Field id={ids.name} label={s.topics.name}>
          <Clearable label={s.topics.name}>
            <input
              autoComplete="off"
              id={ids.name}
              value={name}
              maxLength={60}
              onChange={(e) => {
                setName(e.target.value);
                if (slugAuto) setSlug(slugify(e.target.value));
              }}
              className={inputClass}
            />
          </Clearable>
        </Field>
        {/* The name learners see in the Hebrew UI (D-080); empty = they see the Name. */}
        <Field id={ids.nameHe} label={s.topics.nameHe}>
          <Clearable label={s.topics.nameHe}>
            <input
              autoComplete="off"
              id={ids.nameHe}
              value={nameHe}
              maxLength={60}
              dir="rtl"
              lang="he"
              onChange={(e) => setNameHe(e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        <Field id={ids.slug} label={s.topics.slug}>
          <Clearable label={s.topics.slug}>
            <input
              autoComplete="off"
              id={ids.slug}
              value={slug}
              maxLength={50}
              onChange={(e) => {
                const next = e.target.value.toLowerCase();
                setSlug(next);
                // Clearing the field hands it back to the Name; any other edit takes it over.
                setSlugAuto(next === '');
              }}
              className={inputClass}
              placeholder="home-garden"
              aria-invalid={slugError ? true : undefined}
              aria-describedby={ids.slugNote}
            />
          </Clearable>
          <p
            id={ids.slugNote}
            className={`text-sm ${slugError ? 'text-dontknow' : 'text-muted'}`}
            aria-live="polite"
          >
            {slugError ?? slugNote}
          </p>
        </Field>
        <button type="submit" className={`${ghostButton} md:mt-[1.625rem]`} disabled={!canAdd}>
          + {s.topics.add}
        </button>
      </form>

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : topics.length === 0 ? (
        <p className="py-8 text-center text-muted">{s.topics.empty}</p>
      ) : (
        <div className="flex flex-col gap-2">
          {/* Column headings, desktop only: on phones each row wraps and labels its own fields
              (D-061). Hidden from screen readers: every control carries its own name. */}
          <div
            aria-hidden="true"
            className={`hidden px-3 text-sm font-medium text-muted md:grid md:items-end ${TOPIC_COLUMNS}`}
          >
            <span>{s.topics.columns.topic}</span>
            <span>{s.topics.columns.excludes}</span>
            <span className="text-center">{s.topics.columns.active}</span>
            <span className="text-center">{s.topics.columns.order}</span>
            <span />
          </div>
          <ul ref={listRef} className="flex flex-col gap-2" aria-label={s.topics.title}>
            {ordered.map((c, index) => (
              <li
                key={c.id}
                data-id={c.id}
                // An inactive topic is dimmed, so it stands out without an "Inactive" badge (D-061).
                className={`flex flex-wrap items-center gap-3 rounded-[14px] border border-border bg-surface p-3 md:grid md:items-center ${TOPIC_COLUMNS} ${c.isActive ? '' : 'opacity-55'}`}
              >
                {editing?.id === c.id ? (
                  <form
                    // Name and slug stacked in the Topic column, so the other columns stay put.
                    className="flex w-full min-w-0 flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      update.mutate({
                        id: c.id,
                        body: {
                          name: editing.name.trim(),
                          nameHe: editing.nameHe.trim(),
                          slug: editing.slug.trim(),
                        },
                      });
                    }}
                  >
                    <Clearable>
                      <input
                        autoComplete="off"
                        aria-label={s.topics.name}
                        value={editing.name}
                        maxLength={60}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        className={inputClass}
                      />
                    </Clearable>
                    <Clearable>
                      <input
                        autoComplete="off"
                        aria-label={s.topics.nameHe}
                        placeholder={s.topics.nameHe}
                        value={editing.nameHe}
                        maxLength={60}
                        dir="rtl"
                        lang="he"
                        onChange={(e) => setEditing({ ...editing, nameHe: e.target.value })}
                        className={inputClass}
                      />
                    </Clearable>
                    <Clearable>
                      <input
                        autoComplete="off"
                        aria-label={s.topics.slug}
                        value={editing.slug}
                        maxLength={50}
                        onChange={(e) =>
                          setEditing({ ...editing, slug: e.target.value.toLowerCase() })
                        }
                        className={inputClass}
                      />
                    </Clearable>
                    <div className="flex gap-2">
                      <button type="submit" className={ghostButton}>
                        {s.common.save}
                      </button>
                      <button
                        type="button"
                        className={ghostButton}
                        onClick={() => setEditing(null)}
                      >
                        {s.common.cancel}
                      </button>
                    </div>
                  </form>
                ) : (
                  <TopicName topic={c} />
                )}
                {/* "Can't be combined with" (D-046): set on either topic, applies both ways. The
                  options are the topic names; "—" means no pairing (D-061). */}
                <div className="flex w-full flex-col gap-1 md:w-auto">
                  <span aria-hidden="true" className="text-xs text-muted md:hidden">
                    {s.topics.columns.excludes}
                  </span>
                  <select
                    aria-label={s.topics.excludesLabel(c.name)}
                    value={c.excludesTopicId ?? ''}
                    onChange={(e) =>
                      update.mutate({
                        id: c.id,
                        body: {
                          excludesTopicId: e.target.value === '' ? null : Number(e.target.value),
                        },
                      })
                    }
                    className={inputClass}
                  >
                    <option value="">{s.topics.noExclusion}</option>
                    {ordered
                      .filter((other) => other.id !== c.id)
                      .map((other) => (
                        <option key={other.id} value={other.id}>
                          {other.name}
                        </option>
                      ))}
                  </select>
                </div>
                <label className="flex min-h-11 items-center gap-2 text-sm md:justify-center">
                  <input
                    type="checkbox"
                    checked={c.isActive}
                    aria-label={s.topics.activeLabel(c.name)}
                    onChange={(e) =>
                      update.mutate({ id: c.id, body: { isActive: e.target.checked } })
                    }
                    className="h-5 w-5 accent-[var(--accent)]"
                  />
                  {/* The word only on phones; desktop has the "Active" heading (D-061). */}
                  <span aria-hidden="true" className="md:hidden">
                    {s.topics.columns.active}
                  </span>
                </label>
                <div className="flex gap-1 md:justify-center">
                  <button
                    type="button"
                    className={ghostButton}
                    disabled={index === 0 || reorder.isPending}
                    aria-label={`${c.name} ↑`}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={ghostButton}
                    disabled={index === ordered.length - 1 || reorder.isPending}
                    aria-label={`${c.name} ↓`}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    className={ghostButton}
                    onClick={() =>
                      setEditing({ id: c.id, name: c.name, nameHe: c.nameHe ?? '', slug: c.slug })
                    }
                  >
                    {s.common.edit}
                  </button>
                  <button
                    type="button"
                    className={`${ghostButton} text-dontknow`}
                    onClick={() => setDeleting(c)}
                  >
                    {s.common.delete}
                  </button>
                </div>
              </li>
            ))}
            {builtins.map((c) => (
              <li
                key={c.id}
                data-id={c.id}
                className={`flex flex-wrap items-center gap-3 rounded-[14px] border border-border bg-surface p-3 md:grid md:items-center ${TOPIC_COLUMNS}`}
              >
                <TopicName topic={c} />
                {/* Nothing to set: it fills itself with the terms that have no topic (D-298). */}
                <p className="text-sm text-muted md:col-span-4">{s.topics.builtinNote}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          title={s.topics.deleteTitle(deleting.name)}
          body={s.topics.deleteBody}
          confirmLabel={s.common.delete}
          cancelLabel={s.common.cancel}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** `/admin/languages` (FR-A35): activate, rename and add languages (D-027). */
export function LanguagesPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ['admin', 'languages'], queryFn: adminApi.languages });
  const [editing, setEditing] = useState<{
    code: string;
    name: string;
    nativeName: string;
    nameHe: string;
    labels: Record<CardLabelKey, string>;
  } | null>(null);
  const applied = (data: AdminLanguageList) => {
    queryClient.setQueryData(['admin', 'languages'], data);
    // The learners' languages and card labels come with the home data.
    void queryClient.invalidateQueries({ queryKey: HOME_QUERY_KEY });
  };
  const fail = (e: unknown) =>
    toast.show({ message: errorMessage(e, s.common.genericError), durationMs: 8000 });
  const toggle = useMutation({
    mutationFn: (v: { code: string; isActive: boolean }) =>
      adminApi.setLanguageActive(v.code, v.isActive),
    onSuccess: applied,
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (v: NonNullable<typeof editing>) =>
      adminApi.updateLanguage(v.code, {
        name: v.name,
        nativeName: v.nativeName,
        nameHe: v.nameHe,
        labels: v.labels,
      }),
    onSuccess: (data) => {
      applied(data);
      setEditing(null);
      toast.show({ message: s.languages.saved });
    },
    onError: fail,
  });
  const [deleting, setDeleting] = useState<{ code: string; name: string } | null>(null);
  const remove = useMutation({
    mutationFn: (v: { code: string; name: string }) => adminApi.deleteLanguage(v.code),
    onSuccess: (data, v) => {
      applied(data);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
      setDeleting(null);
      toast.show({ message: s.languages.deleted(v.name) });
    },
    onError: (e) => {
      setDeleting(null);
      fail(e);
    },
  });
  const languages = list.data?.languages ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageTitle>{s.languages.title}</PageTitle>
      <p className="text-sm text-muted">{s.languages.help}</p>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          <ul className="flex flex-col gap-2" aria-label={s.languages.title}>
            {languages.map((l) => (
              <li
                key={l.code}
                className="flex flex-wrap items-center gap-3 rounded-[14px] border border-border bg-surface p-4"
              >
                {editing?.code === l.code ? (
                  <form
                    className="flex flex-1 flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save.mutate({
                        ...editing,
                        name: editing.name.trim(),
                        nativeName: editing.nativeName.trim(),
                        nameHe: editing.nameHe.trim(),
                      });
                    }}
                  >
                    <Clearable className="md:w-56">
                      <input
                        autoComplete="off"
                        aria-label={s.languages.name}
                        value={editing.name}
                        maxLength={40}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        className={inputClass}
                      />
                    </Clearable>
                    <Clearable className="md:w-56">
                      <input
                        autoComplete="off"
                        aria-label={s.languages.nativeName}
                        lang={l.code}
                        dir={l.dir}
                        value={editing.nativeName}
                        maxLength={40}
                        onChange={(e) => setEditing({ ...editing, nativeName: e.target.value })}
                        className={inputClass}
                      />
                    </Clearable>
                    <Clearable className="md:w-56">
                      <input
                        autoComplete="off"
                        aria-label={s.languages.nameHe}
                        placeholder={s.languages.nameHe}
                        lang="he"
                        dir="rtl"
                        value={editing.nameHe}
                        maxLength={40}
                        onChange={(e) => setEditing({ ...editing, nameHe: e.target.value })}
                        className={inputClass}
                      />
                    </Clearable>
                    <CardLabelFields
                      lang={l.code}
                      dir={l.dir}
                      labels={editing.labels}
                      onChange={(labels) => setEditing({ ...editing, labels })}
                    />
                    <button
                      type="submit"
                      className={ghostButton}
                      disabled={
                        !editing.name.trim() ||
                        !editing.nativeName.trim() ||
                        !editing.nameHe.trim() ||
                        save.isPending
                      }
                    >
                      {s.common.save}
                    </button>
                    <button type="button" className={ghostButton} onClick={() => setEditing(null)}>
                      {s.common.cancel}
                    </button>
                  </form>
                ) : (
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {l.name}{' '}
                      <span lang={l.code} dir={l.dir} className="text-muted">
                        ({l.nativeName})
                      </span>{' '}
                      {/* Its name in the Hebrew UI (D-280). */}
                      <span lang="he" dir="rtl" className="text-muted">
                        {l.nameHe || s.languages.nameHeMissing}
                      </span>
                    </p>
                    <p className="text-xs text-muted">
                      {l.code} · {s.languages.direction}: {l.dir.toUpperCase()} ·{' '}
                      {s.languages.script}: {l.script}
                    </p>
                  </div>
                )}
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={l.isActive}
                    aria-label={s.languages.activeLabel(l.name)}
                    disabled={toggle.isPending}
                    onChange={(e) => toggle.mutate({ code: l.code, isActive: e.target.checked })}
                    className="h-5 w-5 accent-[var(--accent)]"
                  />
                  {l.isActive ? s.common.active : <Badge>{s.common.inactive}</Badge>}
                </label>
                {editing?.code !== l.code && (
                  <button
                    type="button"
                    className={ghostButton}
                    aria-label={`${s.common.edit} ${l.name}`}
                    onClick={() =>
                      setEditing({
                        code: l.code,
                        name: l.name,
                        nativeName: l.nativeName,
                        nameHe: l.nameHe,
                        labels: Object.fromEntries(
                          CARD_LABEL_KEYS.map((k) => [k, l.labels[k] ?? '']),
                        ) as Record<CardLabelKey, string>,
                      })
                    }
                  >
                    {s.common.edit}
                  </button>
                )}
                {/* Only an inactive one; the server says what still uses it, if anything. */}
                {editing?.code !== l.code && !l.isActive && (
                  <button
                    type="button"
                    className={ghostButton}
                    aria-label={s.languages.deleteLabel(l.name)}
                    onClick={() => setDeleting({ code: l.code, name: l.name })}
                  >
                    {s.common.delete}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <DirectionsGrid {...list.data} onChanged={applied} onError={fail} />
          <AddLanguageForm languages={languages} onAdded={applied} onError={fail} />
        </>
      )}
      {deleting && (
        <ConfirmDialog
          title={s.languages.deleteTitle(deleting.name)}
          body={s.languages.deleteBody}
          confirmLabel={s.common.delete}
          cancelLabel={s.common.cancel}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(deleting)}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/**
 * A language's card labels (D-229), typed in its own direction. An empty field shows the English
 * label as its placeholder, and the card shows that label. "Translation, also literally" is two
 * lines, so the label column stays narrow.
 */
function CardLabelFields({
  lang,
  dir,
  labels,
  onChange,
}: {
  lang: string;
  dir: 'ltr' | 'rtl';
  labels: Record<CardLabelKey, string>;
  onChange: (labels: Record<CardLabelKey, string>) => void;
}) {
  const baseId = useId();
  return (
    <fieldset className="flex basis-full flex-col gap-2 rounded-[12px] border border-border p-3">
      <legend className="px-1 text-sm font-medium">{s.languages.cardLabels}</legend>
      <p className="text-xs text-muted">{s.languages.cardLabelsHelp}</p>
      <div className="grid grid-cols-1 gap-x-3 gap-y-2 md:grid-cols-2">
        {CARD_LABEL_KEYS.map((key) => {
          const id = `${baseId}-${key}`;
          const props = {
            id,
            lang,
            dir,
            autoComplete: 'off',
            maxLength: 60,
            value: labels[key],
            placeholder: DEFAULT_CARD_LABELS[key],
            className: inputClass,
          };
          return (
            <div key={key} className="flex flex-col gap-1">
              <label htmlFor={id} className="text-xs text-muted">
                {s.languages.labelFields[key]}
              </label>
              {key === 'translationAlsoLiteral' ? (
                <Clearable label={s.languages.labelFields[key]} top>
                  <textarea
                    {...props}
                    rows={2}
                    className={`${inputClass} resize-none`}
                    onChange={(e) => onChange({ ...labels, [key]: e.target.value })}
                  />
                </Clearable>
              ) : (
                <Clearable label={s.languages.labelFields[key]}>
                  <input
                    {...props}
                    onChange={(e) => onChange({ ...labels, [key]: e.target.value })}
                  />
                </Clearable>
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

const EMPTY_LANGUAGE: LanguageCreate = {
  code: '',
  name: '',
  nativeName: '',
  nameHe: '',
  dir: 'ltr',
  script: '',
};

/**
 * "Add a language" (D-027): a preset fills the details (still editable); "Other" leaves them for
 * the admin to type. The language is created inactive.
 */
function AddLanguageForm({
  languages,
  onAdded,
  onError,
}: {
  languages: AdminLanguage[];
  onAdded: (data: AdminLanguageList) => void;
  onError: (e: unknown) => void;
}) {
  const toast = useToast();
  const ids = {
    preset: useId(),
    code: useId(),
    codeNote: useId(),
    name: useId(),
    nativeName: useId(),
    nameHe: useId(),
    script: useId(),
    scriptNote: useId(),
  };
  const [preset, setPreset] = useState('');
  const [form, setForm] = useState<LanguageCreate>(EMPTY_LANGUAGE);
  const set = <K extends keyof LanguageCreate>(key: K, value: LanguageCreate[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const existing = new Set(languages.map((l) => l.code));
  const presets = LANGUAGE_PRESETS.filter((p) => !existing.has(p.code));

  const create = useMutation({
    mutationFn: (body: LanguageCreate) => adminApi.createLanguage(body),
    onSuccess: (data, body) => {
      onAdded(data);
      toast.show({ message: s.languages.added(body.name) });
      setPreset('');
      setForm(EMPTY_LANGUAGE);
    },
    onError,
  });

  const code = form.code.trim();
  const script = form.script.trim();
  const takenBy = languages.find((l) => l.code === code);
  const codeError = !code
    ? null
    : !langCodeSchema.safeParse(code).success
      ? s.languages.codeInvalid
      : takenBy
        ? s.languages.codeTaken(takenBy.name)
        : null;
  const scriptError = script && !isSupportedScript(script) ? s.languages.scriptInvalid : null;
  const body: LanguageCreate = {
    ...form,
    code,
    script,
    name: form.name.trim(),
    nativeName: form.nativeName.trim(),
    nameHe: form.nameHe.trim(),
  };
  const canAdd =
    !!code &&
    !!script &&
    !!body.name &&
    !!body.nativeName &&
    !!body.nameHe &&
    !codeError &&
    !scriptError &&
    !create.isPending;

  return (
    <section
      aria-labelledby={`${ids.preset}-title`}
      className="flex flex-col gap-4 rounded-[14px] border border-border bg-surface p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${ids.preset}-title`} className="text-lg font-semibold">
          {s.languages.addTitle}
        </h2>
        <p className="text-sm text-muted">{s.languages.addHelp}</p>
      </div>
      <form
        className="grid gap-3 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (canAdd) create.mutate(body);
        }}
      >
        <Field id={ids.preset} label={s.languages.preset} className="md:col-span-2">
          <select
            id={ids.preset}
            value={preset}
            onChange={(e) => {
              const next = e.target.value;
              setPreset(next);
              const chosen = presets.find((p) => p.code === next);
              setForm(chosen ?? EMPTY_LANGUAGE);
            }}
            className={inputClass}
          >
            <option value="">{s.languages.presetChoose}</option>
            {presets.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name} ({p.nativeName})
              </option>
            ))}
            <option value="other">{s.languages.presetOther}</option>
          </select>
        </Field>
        {preset !== '' && (
          <>
            <Field id={ids.code} label={s.languages.code}>
              <Clearable label={s.languages.code}>
                <input
                  autoComplete="off"
                  id={ids.code}
                  value={form.code}
                  maxLength={12}
                  onChange={(e) => set('code', e.target.value.toLowerCase())}
                  className={inputClass}
                  placeholder="ar"
                  aria-invalid={codeError ? true : undefined}
                  aria-describedby={ids.codeNote}
                />
              </Clearable>
              <p
                id={ids.codeNote}
                className={`text-sm ${codeError ? 'text-dontknow' : 'text-muted'}`}
                aria-live="polite"
              >
                {codeError ?? s.languages.codeHelp}
              </p>
            </Field>
            <Field id={ids.script} label={s.languages.script}>
              <Clearable label={s.languages.script}>
                <input
                  autoComplete="off"
                  id={ids.script}
                  value={form.script}
                  maxLength={4}
                  onChange={(e) => set('script', e.target.value)}
                  className={inputClass}
                  placeholder="Arab"
                  aria-invalid={scriptError ? true : undefined}
                  aria-describedby={ids.scriptNote}
                />
              </Clearable>
              <p
                id={ids.scriptNote}
                className={`text-sm ${scriptError ? 'text-dontknow' : 'text-muted'}`}
                aria-live="polite"
              >
                {scriptError ?? s.languages.scriptHelp}
              </p>
            </Field>
            <Field id={ids.name} label={s.languages.name}>
              <Clearable label={s.languages.name}>
                <input
                  autoComplete="off"
                  id={ids.name}
                  value={form.name}
                  maxLength={40}
                  onChange={(e) => set('name', e.target.value)}
                  className={inputClass}
                />
              </Clearable>
            </Field>
            <Field id={ids.nativeName} label={s.languages.nativeName}>
              <Clearable label={s.languages.nativeName}>
                <input
                  autoComplete="off"
                  id={ids.nativeName}
                  value={form.nativeName}
                  maxLength={40}
                  lang={code || undefined}
                  dir={form.dir}
                  onChange={(e) => set('nativeName', e.target.value)}
                  className={inputClass}
                />
              </Clearable>
            </Field>
            <Field id={ids.nameHe} label={s.languages.nameHe}>
              <Clearable label={s.languages.nameHe}>
                <input
                  autoComplete="off"
                  id={ids.nameHe}
                  value={form.nameHe}
                  maxLength={40}
                  lang="he"
                  dir="rtl"
                  onChange={(e) => set('nameHe', e.target.value)}
                  className={inputClass}
                />
              </Clearable>
            </Field>
            <fieldset className="md:col-span-2">
              <legend className="mb-2 text-sm text-muted">{s.languages.direction}</legend>
              <div className="flex flex-wrap gap-4">
                {(['rtl', 'ltr'] as const).map((dir) => (
                  <label key={dir} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name={`${ids.preset}-dir`}
                      value={dir}
                      checked={form.dir === dir}
                      onChange={() => set('dir', dir)}
                      className="h-5 w-5 accent-[var(--accent)]"
                    />
                    {dir === 'rtl' ? s.languages.dirRtl : s.languages.dirLtr}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="md:col-span-2">
              <button type="submit" className={ghostButton} disabled={!canAdd}>
                + {create.isPending ? s.languages.adding : s.languages.add}
              </button>
            </div>
          </>
        )}
      </form>
    </section>
  );
}
