import type { AuditEntryView, AuditQuery } from '@myvocab/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { adminStrings as s } from '../../strings-admin';
import { useDebounced } from '../setup/useDebounced';
import { deployedText } from './Dashboard';
import { adminApi } from './admin-api';
import { timeText } from './LogsPage';
import { ErrorState, Field, ghostButton, inputClass, Loading, PageTitle, IdBadge } from './ui';
import { Clearable } from '../../components/ClearableField';

/** `/admin/audit` (FR-A70): read-only, filters, detail JSON. */
export function AuditPage() {
  const ids = { actor: useId(), action: useId(), type: useId(), from: useId(), to: useId() };
  const [actor, setActor] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const filters = useDebounced(
    { actor: actor.trim(), action: action.trim(), entityType: entityType.trim(), from, to },
    300,
  );
  const q: AuditQuery = {
    ...(filters.actor ? { actor: filters.actor } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.from ? { from: new Date(`${filters.from}T00:00:00`).getTime() } : {}),
    ...(filters.to ? { to: new Date(`${filters.to}T23:59:59.999`).getTime() } : {}),
  };
  const list = useInfiniteQuery({
    queryKey: ['admin', 'audit', q],
    queryFn: ({ pageParam }) =>
      adminApi.audit({ ...q, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const entries = list.data?.pages.flatMap((p) => p.entries) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle>{s.audit.title}</PageTitle>
        {/* As on Logs: read again on demand, with the filters as they are. */}
        <div className="flex items-center gap-3">
          {list.dataUpdatedAt > 0 && (
            <span className="text-sm text-muted tabular-nums" data-testid="audit-updated">
              {s.audit.updated(timeText(list.dataUpdatedAt))}
            </span>
          )}
          <button
            type="button"
            className={ghostButton}
            disabled={list.isFetching}
            onClick={() => void list.refetch()}
          >
            {list.isFetching && !list.isPending ? s.common.loading : s.audit.refresh}
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-border bg-surface p-4 lg:grid-cols-5">
        <Field id={ids.actor} label={s.audit.actor} className="col-span-2 lg:col-span-1">
          <Clearable label={s.audit.actor}>
            <input
              autoComplete="off"
              id={ids.actor}
              value={actor}
              maxLength={200}
              onChange={(e) => setActor(e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        <Field id={ids.action} label={s.audit.action}>
          <Clearable label={s.audit.action}>
            <input
              autoComplete="off"
              id={ids.action}
              value={action}
              maxLength={60}
              placeholder="item."
              onChange={(e) => setAction(e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        <Field id={ids.type} label={s.audit.entityType}>
          <Clearable label={s.audit.entityType}>
            <input
              autoComplete="off"
              id={ids.type}
              value={entityType}
              maxLength={40}
              placeholder="item"
              onChange={(e) => setEntityType(e.target.value)}
              className={inputClass}
            />
          </Clearable>
        </Field>
        <Field id={ids.from} label={s.audit.from} className="min-w-0">
          <input
            id={ids.from}
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={`${inputClass} date-fit`}
          />
        </Field>
        <Field id={ids.to} label={s.audit.to} className="min-w-0">
          <input
            id={ids.to}
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={`${inputClass} date-fit`}
          />
        </Field>
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState onRetry={() => void list.refetch()} />
      ) : entries.length === 0 ? (
        <p className="py-8 text-center text-muted">{s.audit.empty}</p>
      ) : (
        // The header row stays put while the entries scroll under it (as on the Import page).
        <div className="max-h-[70dvh] overflow-auto rounded-[14px] border border-border bg-surface">
          <table className="w-full text-left text-sm" aria-label={s.audit.title}>
            <thead className="sticky top-0 z-10 bg-surface-2 text-muted">
              <tr>
                <th className="py-2 ps-3 pe-2 font-medium whitespace-nowrap">{s.audit.time}</th>
                <th className="px-2 py-2 font-medium">{s.audit.actionColumn}</th>
                <th className="px-2 py-2 font-medium">{s.audit.entityColumn}</th>
                <th className="px-2 py-2 font-medium">{s.audit.idColumn}</th>
                <th className="py-2 ps-2 pe-3 font-medium">{s.audit.actorColumn}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <AuditRow key={e.id} entry={e} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.hasNextPage && (
        <div className="flex justify-center">
          <button
            type="button"
            className={ghostButton}
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? s.common.loading : s.common.loadMore}
          </button>
        </div>
      )}
    </div>
  );
}

/** "amir" for "amir@gmail.com": the full address is the tooltip. */
export function shortActor(email: string): string {
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : email;
}

function AuditRow({ entry }: { entry: AuditEntryView }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const cell = 'px-2 py-2 align-top whitespace-nowrap first:ps-3 last:pe-3';
  const id = entry.entityId;
  return (
    <>
      <tr className="border-t border-border">
        {/* "07/12/2026 10:09" (as the deploy time on the Dashboard), short enough for one table row. */}
        <td className={`${cell} text-muted tabular-nums`}>
          {deployedText(new Date(entry.createdAt).toISOString())}
        </td>
        <td className={`${cell} font-mono`}>
          {entry.details === null ? (
            entry.action
          ) : (
            // The action opens its details under the row (no separate Details column).
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailsId}
              title={open ? s.audit.hideDetails : s.audit.details}
              onClick={() => setOpen((v) => !v)}
              className="cursor-pointer text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {entry.action}
            </button>
          )}
        </td>
        <td className={`${cell} text-muted`}>{entry.entityType}</td>
        <td className={`${cell} text-muted`}>
          {id &&
            // Terms and meanings have UUIDs: small, grey, on one line and copyable (PRD §7).
            (/^[0-9a-f]{8}-/.test(id) ? (
              <IdBadge id={id} nowrap />
            ) : (
              <span className="font-mono text-xs">{id}</span>
            ))}
        </td>
        <td className={`${cell} text-muted`}>
          {entry.actorEmail ? (
            <span title={entry.actorEmail}>{shortActor(entry.actorEmail)}</span>
          ) : (
            (entry.actorUserId ?? s.audit.system)
          )}
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5} className="px-3 pb-3">
            <pre
              id={detailsId}
              className="max-h-96 overflow-auto rounded-[10px] bg-surface-2 p-3 text-xs"
            >
              {JSON.stringify(entry.details, null, 2)}
            </pre>
          </td>
        </tr>
      )}
    </>
  );
}
