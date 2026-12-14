import type { AdminTermCreate } from '@myvocab/contracts';
import { TERM_LIMITS } from '@myvocab/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button3D } from '../../components/Button3D';
import { useToast } from '../../components/Toast';
import { ApiError } from '../../lib/api';
import { BackLink, backState, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi, errorMessage, fieldErrors, sameLettersTerms } from './admin-api';
import {
  languagesFor,
  MeaningGuard,
  meaningSummary,
  TermFields,
  TermPicker,
  useCatalog,
  type GuardMeaning,
  type TermFieldsValue,
} from './term-parts';
import { QUICK_TERMS_QUERY } from './QuickTermForm';
import { ghostButton, inputClass, Loading, PageTitle } from './ui';
import { Clearable } from '../../components/ClearableField';

type FirstMeaning = {
  glosses: Record<string, string>;
  translations: Record<string, string[]>;
  /** Typed in a language's box, not added yet: Create takes it too. */
  typed: Record<string, string>;
};

const emptyMeaning = (): FirstMeaning => ({ glosses: {}, translations: {}, typed: {} });

const withText = (list: readonly string[] = [], text: string) =>
  list.some((t) => t.toLowerCase() === text.toLowerCase()) ? [...list] : [...list, text];

/**
 * `/admin/terms/new`: New term on one screen (PRD §7). Language, text, topics and Card, then the
 * first meaning: glosses and translations per language (translations that don't exist yet are
 * created with Card: No). "Create and add another" keeps the language, topics and Card.
 * Opened from a quick term (`?quick=<id>`, D-274): its language and text are filled in, its note is
 * shown above, and creating the term removes it.
 */
export function NewTermPage() {
  const navigate = useNavigate();
  const back = useBackFrom();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { languages, topics, ready } = useCatalog();
  const langId = useId();
  const [lang, setLang] = useState('');
  const [fields, setFields] = useState<TermFieldsValue>({
    text: '',
    isCard: true,
    // New terms start outside the sample set (D-038).
    inSampleSet: false,
    topicIds: [],
  });
  const [meaning, setMeaning] = useState<FirstMeaning>(emptyMeaning);
  const [join, setJoin] = useState<GuardMeaning | null>(null);
  const [guard, setGuard] = useState<{
    text: string;
    lang: string;
    meanings: GuardMeaning[];
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();
  const quickId = params.get('quick');
  const quickTerms = useQuery({
    queryKey: QUICK_TERMS_QUERY,
    queryFn: adminApi.quickTerms,
    enabled: quickId !== null,
  });
  // Gone (made or removed in another tab): a plain New term page.
  const quick = quickTerms.data?.quickTerms.find((q) => q.id === quickId) ?? null;
  const filledFrom = useRef<string | null>(null);
  useEffect(() => {
    if (!quick || filledFrom.current === quick.id) return;
    filledFrom.current = quick.id;
    setLang(quick.lang);
    setFields((f) => ({ ...f, text: quick.text }));
  }, [quick]);
  const active = languages.filter((l) => l.isActive);
  const chosenLang = lang || active[0]?.code || languages[0]?.code || '';
  const own = languages.find((l) => l.code === chosenLang);

  /** The text as a chip, and its box empty again. */
  const addTranslation = (code: string, text: string) =>
    setMeaning((m) => ({
      ...m,
      translations: { ...m.translations, [code]: withText(m.translations[code], text) },
      typed: { ...m.typed, [code]: '' },
    }));

  /** A translation that already has meanings: offers to join one (the guard). */
  async function asksToJoin(code: string, text: string): Promise<boolean> {
    const found = await adminApi.lookup(code, text).catch(() => null);
    if (!found?.term || found.term.meanings.length === 0) return false;
    setGuard({ text, lang: code, meanings: found.term.meanings });
    return true;
  }

  // Create was clicked while a translation was being looked up: Create takes it from its box.
  const creates = useRef(0);
  async function tryAdd(code: string, text: string): Promise<boolean> {
    const before = creates.current;
    if ((await asksToJoin(code, text)) || creates.current !== before) return false;
    addTranslation(code, text);
    return true;
  }

  async function create(next: 'list' | 'another' | 'open') {
    creates.current += 1;
    setBusy(true);
    setError(null);
    const glosses = Object.fromEntries(Object.entries(meaning.glosses).filter(([, v]) => v.trim()));
    const translations = Object.fromEntries(
      Object.entries(meaning.translations).filter(([, v]) => v.length > 0),
    );
    if (!join) {
      for (const [code, typed] of Object.entries(meaning.typed)) {
        const text = typed.trim();
        if (!text) continue;
        // The same question as on Enter.
        if (await asksToJoin(code, text)) {
          setBusy(false);
          return;
        }
        translations[code] = withText(translations[code], text);
      }
    }
    const hasFirst = Object.keys(glosses).length > 0 || Object.keys(translations).length > 0;
    const body: AdminTermCreate = {
      lang: chosenLang,
      ...fields,
      ...(!join && hasFirst ? { firstMeaning: { glosses, translations } } : {}),
      ...(quick ? { quickTermId: quick.id } : {}),
    };
    try {
      let term = await adminApi.createTerm(body);
      if (join) term = await adminApi.addMeaning(term.termId, join.meaningId);
      queryClient.setQueryData(['admin', 'term', term.termId], term);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'terms'] });
      if (quick) void queryClient.invalidateQueries({ queryKey: QUICK_TERMS_QUERY });
      toast.show({ message: s.editor.created(term.text) });
      if (next === 'another') {
        setFields((f) => ({ ...f, text: '' }));
        setMeaning(emptyMeaning());
        setJoin(null);
        // The next one is a new term of its own.
        if (quickId) setParams({}, { replace: true });
      } else if (next === 'list' && quick) {
        // Back to the quick terms, for the next one (as Back would, when it came from there).
        if (back?.path === '/admin/quick-terms') void navigate(-1);
        else navigate('/admin/quick-terms', { replace: true });
      } else {
        navigate(next === 'open' ? `/admin/terms/${term.termId}` : '/admin/terms', {
          replace: next === 'open',
        });
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!ready || (quickId !== null && quickTerms.isPending)) return <Loading />;
  const duplicateId =
    error instanceof ApiError
      ? (error.details as { termId?: string } | undefined)?.termId
      : undefined;
  const ordered = languagesFor(chosenLang, languages);

  return (
    <div className="flex flex-col gap-4">
      {/* From the Terms list: back to it as it was left; otherwise "All terms" (D-157). */}
      {back?.path === '/admin/terms' || back?.path === '/admin/quick-terms' ? (
        <BackLink text={s.nav.backTo(back.label)} className="text-sm" />
      ) : (
        <Link to="/admin/terms" className="text-sm text-accent">
          ← {s.editor.back}
        </Link>
      )}
      <PageTitle>{s.editor.newTitle}</PageTitle>
      {quick && (
        <div className="rounded-[14px] border border-border bg-surface-2 px-4 py-3 text-sm">
          <p className="text-muted">{s.quickTerms.fromQuick}</p>
          <p className="mt-1">
            <bdi lang={quick.lang} dir={quick.dir} className="font-semibold">
              {quick.text}
            </bdi>
            {quick.note && (
              <>
                {' · '}
                <bdi dir="auto" className="text-muted">
                  {quick.note}
                </bdi>
              </>
            )}
          </p>
        </div>
      )}
      <div className="grid gap-4 rounded-[14px] border border-border bg-surface p-5 md:grid-cols-2">
        <div className="flex flex-col gap-1.5 md:col-span-2">
          <label htmlFor={langId} className="text-sm text-muted">
            {s.editor.language}
          </label>
          <select
            id={langId}
            value={chosenLang}
            onChange={(e) => {
              setLang(e.target.value);
              setMeaning(emptyMeaning());
              setJoin(null);
            }}
            className={inputClass}
          >
            {/* Inactive languages too, so their terms can be prepared (D-027). */}
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.isActive ? l.name : s.editor.inactiveOption(l.name)}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted">
            {own && !own.isActive
              ? s.editor.inactiveLanguageNote(own.name)
              : s.editor.languageFixed}
          </p>
        </div>
        <TermFields
          value={fields}
          onChange={setFields}
          topics={topics}
          errors={fieldErrors(error)}
          lang={chosenLang}
          dir={own?.dir ?? 'ltr'}
        />
      </div>

      <section
        aria-label={s.editor.firstMeaning}
        className="flex flex-col gap-4 rounded-[14px] border border-border bg-surface p-5"
      >
        <h2 className="text-lg font-semibold">{s.editor.firstMeaning}</h2>
        {join ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              {s.editor.guardWillJoin} <span className="text-muted">{meaningSummary(join)}</span>
            </p>
            <button type="button" className={ghostButton} onClick={() => setJoin(null)}>
              {s.editor.guardUndo}
            </button>
          </div>
        ) : (
          <div className="flex flex-col divide-y divide-border">
            {ordered.map((l) => {
              const isOwn = l.code === chosenLang;
              const chips = meaning.translations[l.code] ?? [];
              return (
                <div
                  key={l.code}
                  className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[8rem_1fr]"
                >
                  <p className="font-medium">
                    {l.name}{' '}
                    {!l.isActive && (
                      <span className="text-xs text-dontknow">{s.editor.inactiveShort}</span>
                    )}
                  </p>
                  <div className="flex min-w-0 flex-col gap-3">
                    {!isOwn && (
                      <div>
                        <p className="mb-1 text-sm text-muted">{s.editor.translations}</p>
                        <div className="flex flex-wrap items-center gap-2">
                          {chips.map((t) => (
                            <span
                              key={t}
                              className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm"
                            >
                              <bdi lang={l.code} dir={l.dir}>
                                {t}
                              </bdi>
                              <button
                                type="button"
                                aria-label={s.editor.unlinkTerm(t)}
                                className="ms-1 rounded px-1 text-muted hover:text-dontknow"
                                onClick={() =>
                                  setMeaning((m) => ({
                                    ...m,
                                    translations: {
                                      ...m.translations,
                                      [l.code]: chips.filter((c) => c !== t),
                                    },
                                  }))
                                }
                              >
                                ×
                              </button>
                            </span>
                          ))}
                          <TermPicker
                            lang={l.code}
                            dir={l.dir}
                            label={s.editor.addTermLabel(s.editor.translations, l.name)}
                            exclude={chips}
                            disabled={busy || chips.length >= TERM_LIMITS.termsPerLanguageMax}
                            typed={meaning.typed[l.code] ?? ''}
                            onTypedChange={(value) =>
                              setMeaning((m) => ({ ...m, typed: { ...m.typed, [l.code]: value } }))
                            }
                            onAdd={(text) => tryAdd(l.code, text)}
                          />
                        </div>
                      </div>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="text-sm text-muted">{s.editor.gloss}</span>
                      <Clearable label={s.editor.gloss}>
                        <input
                          lang={l.code}
                          dir={l.dir}
                          autoComplete="off"
                          maxLength={TERM_LIMITS.glossMax}
                          placeholder={s.editor.glossPlaceholder}
                          value={meaning.glosses[l.code] ?? ''}
                          onChange={(e) =>
                            setMeaning((m) => ({
                              ...m,
                              glosses: { ...m.glosses, [l.code]: e.target.value },
                            }))
                          }
                          className={inputClass}
                        />
                      </Clearable>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {error !== null && (
        <p role="alert" className="text-sm text-dontknow">
          {errorMessage(error, s.common.genericError)}{' '}
          {duplicateId && (
            <Link
              to={`/admin/terms/${duplicateId}`}
              state={backState(s.editor.newTitle, '/admin/terms/new')}
              className="text-accent underline"
            >
              {s.editor.duplicate}
            </Link>
          )}
          {sameLettersTerms(error).map((t) => (
            <Link
              key={t.termId}
              to={`/admin/terms/${t.termId}`}
              state={backState(s.editor.newTitle, '/admin/terms/new')}
              className="me-3 text-accent underline"
            >
              {s.editor.openTerm(t.text)}
            </Link>
          ))}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button3D disabled={busy || !fields.text.trim()} onClick={() => void create('list')}>
          {busy ? s.editor.creating : s.editor.create}
        </Button3D>
        <button
          type="button"
          className={ghostButton}
          disabled={busy || !fields.text.trim()}
          onClick={() => void create('another')}
        >
          {s.editor.createAnother}
        </button>
        <button
          type="button"
          className={ghostButton}
          disabled={busy || !fields.text.trim()}
          onClick={() => void create('open')}
        >
          {s.editor.createOpen}
        </button>
      </div>

      {guard && (
        <MeaningGuard
          text={guard.text}
          meanings={guard.meanings}
          onCancel={() => setGuard(null)}
          onNew={() => {
            addTranslation(guard.lang, guard.text);
            setGuard(null);
          }}
          onJoin={(meaningId) => {
            setJoin(guard.meanings.find((m) => m.meaningId === meaningId) ?? null);
            setMeaning(emptyMeaning());
            setGuard(null);
          }}
        />
      )}
    </div>
  );
}
