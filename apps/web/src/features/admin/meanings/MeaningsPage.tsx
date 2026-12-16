import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { backState } from '../../../components/BackLink';
import { useToast } from '../../../components/Toast';
import { adminStrings as s } from '../../../strings-admin';
import { adminApi } from '../admin-api';
import { TermPicker, useCatalog } from '../term-parts';
import { Loading } from '../ui';

const s2 = s.meanings;

/**
 * Meanings (D-288, part 1): find a term, and its Resolve page opens with the meanings around it.
 */
export function MeaningsPage() {
  const { languages, ready } = useCatalog();
  const active = languages.filter((l) => l.isActive);
  const [code, setCode] = useState<string | null>(null);
  const lang = active.find((l) => l.code === code) ?? active[0];
  const navigate = useNavigate();
  const toast = useToast();
  const selectId = useId();
  if (!ready) return <Loading />;
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <h1 className="text-xl font-semibold">{s2.pickTitle}</h1>
      <p className="text-sm text-muted">{s2.pickHelp}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="text-sm text-muted">
            {s2.pickLang}
          </label>
          <select
            id={selectId}
            value={lang?.code ?? ''}
            onChange={(e) => setCode(e.target.value)}
            className="min-h-11 rounded-lg border border-border bg-surface-2 px-2.5"
          >
            {active.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        {lang && (
          <div className="min-w-60 flex-1">
            <TermPicker
              key={lang.code}
              lang={lang.code}
              dir={lang.dir}
              label={s2.pickTerm}
              exclude={[]}
              placeholder={s2.findTerm}
              onAdd={async (text) => {
                const found = (await adminApi.lookup(lang.code, text).catch(() => null))?.term;
                if (!found) {
                  toast.show({ message: s2.noSuchTerm(text) });
                  return false;
                }
                void navigate(`/admin/meanings/around/${found.termId}`, {
                  state: backState(s.nav.meanings, '/admin/meanings'),
                });
                return true;
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
