import type { AdminLanguageList } from '@myvocab/contracts';
import { useMutation } from '@tanstack/react-query';
import { useId } from 'react';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';

/**
 * Which directions learners and guests can practise (D-259): a row per language of the term, a
 * column per language of the answer. Inactive languages are here too, so their directions can be
 * turned off before they go live.
 */
export function DirectionsGrid({
  languages,
  directions,
  onChanged,
  onError,
}: AdminLanguageList & {
  onChanged: (data: AdminLanguageList) => void;
  onError: (e: unknown) => void;
}) {
  const titleId = useId();
  const change = useMutation({
    mutationFn: adminApi.setDirection,
    onSuccess: onChanged,
    onError,
  });
  const name = (l: AdminLanguageList['languages'][number]) => (
    <>
      {l.name}
      {!l.isActive && (
        <span className="block text-xs font-normal text-muted">{s.languages.inactiveMark}</span>
      )}
    </>
  );
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-[14px] border border-border bg-surface p-4"
    >
      <h2 id={titleId} className="text-lg font-semibold">
        {s.languages.directionsTitle}
      </h2>
      <p className="text-sm text-muted">{s.languages.directionsHelp}</p>
      {/* Many languages: the grid scrolls sideways, not the page. */}
      <div className="relative overflow-x-auto">
        <table className="text-sm">
          <thead>
            <tr className="text-muted">
              <td />
              <th
                scope="colgroup"
                colSpan={languages.length}
                className="px-3 text-start font-normal"
              >
                {s.languages.answerIn}
              </th>
            </tr>
            <tr>
              <th scope="col" className="py-2 pe-3 text-start align-bottom font-normal text-muted">
                {s.languages.termIn}
              </th>
              {languages.map((l) => (
                <th key={l.code} scope="col" className="px-3 py-2 text-start align-bottom">
                  {name(l)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {languages.map((from) => (
              <tr key={from.code} className="border-t border-border">
                <th scope="row" className="py-1 pe-3 text-start">
                  {name(from)}
                </th>
                {languages.map((to) => {
                  const d = directions.find(
                    (x) => x.langSource === from.code && x.langTarget === to.code,
                  );
                  if (!d) return <td key={to.code} />;
                  return (
                    <td key={to.code} className="px-3 py-1">
                      <label className="flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={d.isOn}
                          disabled={change.isPending}
                          aria-label={s.languages.directionLabel(from.name, to.name, d.cards)}
                          onChange={(e) =>
                            change.mutate({
                              langSource: from.code,
                              langTarget: to.code,
                              isOn: e.target.checked,
                            })
                          }
                          className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                        />
                        <span className={d.isOn ? '' : 'text-muted'}>
                          {d.cards.toLocaleString('en-US')}
                        </span>
                      </label>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
