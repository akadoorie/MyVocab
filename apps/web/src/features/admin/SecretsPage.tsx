import { SECRETS, type AdminSecrets, type SecretId, type SecretView } from '@myvocab/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { BackLink, useBackFrom } from '../../components/BackLink';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { deployedText } from './Dashboard';
import { ErrorState, ghostButton, Loading, PageTitle } from './ui';

const t = s.secrets;
const DAY = 86_400_000;

type Meta = (typeof SECRETS)[number];
type LinkId = keyof typeof t.links;
type Repos = AdminSecrets['repos'];

/** Where each step's link goes; a GitHub link needs its repository's name (from the server). */
function hrefOf(link: LinkId, repos: Repos): string | null {
  const gh = (repo: string | null, path: string) =>
    repo ? `https://github.com/${repo}/${path}` : null;
  switch (link) {
    case 'worker':
      return 'https://dash.cloudflare.com/?to=/:account/workers/services/view/myvocab/production/settings';
    case 'appEnv':
      return gh(repos.app, 'settings/environments');
    case 'contentSecrets':
      return gh(repos.content, 'settings/secrets/actions');
    case 'contentEnv':
      return gh(repos.content, 'settings/environments');
    case 'backupsRun':
      return gh(repos.content, 'actions/workflows/backups.yml');
  }
}

/** The Renew column: where to go first, or a new random value for the secrets made by hand. */
function renewAction(
  meta: Meta,
  repos: Repos,
): { place: keyof typeof t.places; href: string } | 'generate' | null {
  if (meta.kind === 'token')
    return { place: 'cloudflare', href: 'https://dash.cloudflare.com/profile/api-tokens' };
  if (meta.kind === 'secret') return 'generate';
  if (meta.id === 'googleSecret')
    return { place: 'google', href: 'https://console.cloud.google.com/apis/credentials' };
  if (meta.id === 'turnstileSecret')
    return { place: 'turnstile', href: 'https://dash.cloudflare.com/?to=/:account/turnstile' };
  const href = hrefOf('contentSecrets', repos);
  return href ? { place: 'github', href } : null;
}

/** 32 random bytes as hex (64 characters), made in the browser; never sent or kept. */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The Status column's words for a secret. */
export function statusText(view: SecretView, now: number): string {
  if (view.set === false) return t.missing;
  if (view.expires === undefined) return view.set ? t.set : t.inGitHub;
  if (view.expires === null) return t.unknown[view.id] ?? '';
  if (view.expires === 'never') return t.noEndDate;
  if (view.expires === 'inactive') return t.inactive;
  const days = Math.ceil((Date.parse(view.expires) - now) / DAY);
  return t.expiresOn(deployedText(view.expires).slice(0, 10), days);
}

/** `/admin/secrets` (D-223): every token, secret and key; values are never shown. */
export function SecretsPage() {
  const back = useBackFrom();
  const q = useQuery({ queryKey: ['admin', 'secrets'], queryFn: adminApi.secrets });
  // The time the page was read, for the days left (not on every render).
  const [now] = useState(() => Date.now());
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const rows = SECRETS.flatMap((meta) => {
    const view = d.secrets.find((v) => v.id === meta.id);
    return view ? [{ meta, view }] : [];
  });
  return (
    <div className="flex flex-col gap-4">
      {back && <BackLink text={s.nav.backTo(back.label)} className="text-sm" />}
      <PageTitle>{t.title}</PageTitle>
      {/* Wide screens (2xl): one table; narrower: a card per secret with the same fields. */}
      <div className="hidden rounded-[14px] border border-border bg-surface 2xl:block">
        {/* Fixed shares of the width, so all nine columns fit without scrolling sideways. */}
        <table className="w-full table-fixed text-sm" aria-label={t.title}>
          <colgroup>
            {COLUMNS.map(([key, width]) => (
              <col key={key} style={{ width }} />
            ))}
          </colgroup>
          <thead className="text-start text-muted">
            <tr>
              {COLUMNS.map(([key]) => (
                <th key={key} className="px-3 py-2 text-start font-medium">
                  {t.head[key]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ meta, view }) => (
              <SecretRow key={meta.id} meta={meta} view={view} repos={d.repos} now={now} />
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-3 2xl:hidden">
        {rows.map(({ meta, view }) => (
          <li
            key={meta.id}
            className="flex flex-col gap-3 rounded-[14px] border border-border bg-surface p-4"
            data-testid={`secret-card-${meta.id}`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 className="font-semibold">
                {t.items[meta.id].name}{' '}
                <span className="font-normal text-muted">· {t.kinds[meta.kind]}</span>
              </h2>
              <Status view={view} now={now} />
            </div>
            <Variable name={meta.variable} />
            <Field label={t.head.why}>{t.items[meta.id].why}</Field>
            <Field label={t.head.how}>
              <Steps id={meta.id} repos={d.repos} />
            </Field>
            <Field label={t.head.effect}>{t.items[meta.id].effect}</Field>
            <Field label={t.head.ifExpires}>{ifExpires(meta.id)}</Field>
            <CardRenew meta={meta} repos={d.repos} />
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted">{t.notSecrets}</p>
    </div>
  );
}

/** The table's columns and their shares of its width. */
const COLUMNS = [
  ['kind', '5%'],
  ['variable', '11%'],
  ['name', '9%'],
  ['why', '12%'],
  ['how', '22%'],
  ['effect', '10%'],
  ['ifExpires', '12%'],
  ['status', '9%'],
  ['renew', '10%'],
] as const satisfies readonly (readonly [keyof typeof t.head, string])[];

/** A variable's name, breaking only after an underscore (never inside a word). */
function Variable({ name }: { name: string }) {
  const parts = name.split('_');
  return (
    <code className="text-xs">
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              _<wbr />
            </>
          )}
        </span>
      ))}
    </code>
  );
}

/** One table row; a generated value opens on a full-width line under it. */
function SecretRow({
  meta,
  view,
  repos,
  now,
}: {
  meta: Meta;
  view: SecretView;
  repos: Repos;
  now: number;
}) {
  const [value, setValue] = useState<string | null>(null);
  const item = t.items[meta.id];
  return (
    <>
      <tr className="border-t border-border align-top" data-testid={`secret-${meta.id}`}>
        <td className="px-3 py-3 text-muted">{t.kinds[meta.kind]}</td>
        <td className="px-3 py-3">
          <Variable name={meta.variable} />
        </td>
        <td className="px-3 py-3 font-medium">{item.name}</td>
        <td className="px-3 py-3 text-muted">{item.why}</td>
        <td className="px-3 py-3">
          <Steps id={meta.id} repos={repos} />
        </td>
        <td className="px-3 py-3 text-muted">{item.effect}</td>
        <td className="px-3 py-3 text-muted">{ifExpires(meta.id)}</td>
        <td className="px-3 py-3">
          <Status view={view} now={now} />
        </td>
        <td className="px-3 py-3">
          <Renew meta={meta} repos={repos} onGenerate={() => setValue(randomSecret())} />
        </td>
      </tr>
      {value && (
        <tr>
          <td colSpan={COLUMNS.length} className="px-3 pb-3">
            <GeneratedValue value={value} label={item.name} />
          </td>
        </tr>
      )}
    </>
  );
}

/** On a card: the button, and the generated value under it. */
function CardRenew({ meta, repos }: { meta: Meta; repos: Repos }) {
  const [value, setValue] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <Renew meta={meta} repos={repos} onGenerate={() => setValue(randomSecret())} />
      {value && <GeneratedValue value={value} label={t.items[meta.id].name} />}
    </div>
  );
}

function ifExpires(id: SecretId): string {
  const item = t.items[id] as { ifExpires?: string };
  return item.ifExpires ?? t.doesntExpire;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="text-xs font-medium text-muted">{label}</span>
      <div>{children}</div>
    </div>
  );
}

/** The steps, numbered; a step may end with a link to where it happens. */
function Steps({ id, repos }: { id: SecretId; repos: Repos }) {
  const steps = t.items[id].how as readonly (readonly [string, LinkId?])[];
  return (
    <ol className="flex list-decimal flex-col gap-1 ps-4">
      {steps.map(([text, link]) => {
        const href = link ? hrefOf(link, repos) : null;
        return (
          <li key={text}>
            {text}
            {href && link && (
              <>
                {' '}
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="whitespace-nowrap text-accent underline underline-offset-2"
                >
                  {t.links[link]} <span aria-hidden="true">↗</span>
                </a>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function Status({ view, now }: { view: SecretView; now: number }) {
  const text = statusText(view, now);
  const tone =
    view.status === 'danger'
      ? 'text-dontknow'
      : view.status === 'warn'
        ? 'text-hint'
        : 'text-muted';
  return (
    <div className="flex flex-col gap-0.5 text-sm">
      <span className="inline-flex flex-wrap items-center gap-x-2">
        {(view.status === 'warn' || view.status === 'danger') && (
          <span
            aria-hidden="true"
            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${view.status === 'danger' ? 'bg-dontknow' : 'bg-hint'}`}
          />
        )}
        <span className={tone}>{text}</span>
      </span>
      {typeof view.checkedAt === 'number' && (
        <span className="text-xs text-hint">
          {t.checked(deployedText(new Date(view.checkedAt).toISOString()))}
        </span>
      )}
    </div>
  );
}

function Renew({ meta, repos, onGenerate }: { meta: Meta; repos: Repos; onGenerate: () => void }) {
  const action = renewAction(meta, repos);
  if (action === 'generate') {
    return (
      <button
        type="button"
        className={`${ghostButton} w-fit whitespace-nowrap`}
        onClick={onGenerate}
      >
        {t.generate}
      </button>
    );
  }
  if (!action) return null;
  return (
    <a
      href={action.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t.open(t.places[action.place])}
      className={`${ghostButton} inline-flex w-fit items-center gap-1 whitespace-nowrap`}
    >
      {t.places[action.place]} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** A new random value to copy, shown until the page is left; never sent anywhere. */
function GeneratedValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted">{t.generated}</span>
      <div className="flex items-center gap-2">
        <input
          readOnly
          value={value}
          aria-label={`${t.generated}: ${label}`}
          className="min-w-0 flex-1 rounded-[8px] border border-border bg-surface-2 px-2 py-1 font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          className={`${ghostButton} whitespace-nowrap`}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => setCopied(true));
          }}
        >
          {copied ? t.copied : t.copy}
        </button>
      </div>
    </div>
  );
}
