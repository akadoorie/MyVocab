import {
  adminCardResponseSchema,
  adminLanguageListSchema,
  adminStatsSchema,
  adminUsageSchema,
  adminLearnersSchema,
  adminTermListResponseSchema,
  adminTermSchema,
  adminTopicListSchema,
  adminTopicNameListSchema,
  adminTopicSchema,
  adminUserListResponseSchema,
  adminUserSchema,
  auditListResponseSchema,
  adminBackupsSchema,
  adminBackupsLiveSchema,
  adminStorageSchema,
  adminSecretsSchema,
  adminLogsSchema,
  adminUsageDetailsSchema,
  bulkTopicsResponseSchema,
  cardFlagListSchema,
  cardFlagSchema,
  errorResponseSchema,
  importReportSchema,
  quickTermListSchema,
  quickTermSchema,
  settingsSchema,
  meaningGroupSchema,
  meaningListSchema,
  termMeaningsBriefSchema,
  trashListResponseSchema,
  type AdminTermCreate,
  type AdminTermListQuery,
  type AdminTermSave,
  type MeaningGroupSave,
  type MeaningListQuery,
  type AdminLogsQuery,
  type AdminUsageDetailsQuery,
  type AdminUserPatch,
  type AuditQuery,
  type CardFlagSave,
  type DirectionSwitch,
  type LanguageCreate,
  type QuickTermCreate,
  type QuickTermUpdate,
  type SettingsUpdate,
} from '@myvocab/contracts';
import type { CardLabelKey } from '@myvocab/core';
import { z } from 'zod';
import { ApiError } from '../../lib/api';
import { isAdminPath } from '../../lib/locale';

/**
 * Where Cloudflare Access returns to after its code when the quick-term panel on Home found it
 * expired: a page that opens Home with the panel open (router.tsx). Under /admin, so Access asks.
 */
export const QUICK_TERM_SIGN_IN = '/admin/back-to-quick-term';
/** The same from a practice, where an admin fixes a card (D-281): back to the practice. */
export const PRACTICE_SIGN_IN = '/admin/back-to-practice';

/** The cards flagged to fix (D-281): on Quick terms, in the editor, and in a practice's ✎. */
export const CARD_FLAGS_QUERY = ['admin', 'cardFlags'] as const;
const SIGN_IN_TRIED_KEY = 'myvocab.accessSignInTried';
/** A full page load (a seam for the tests, which can't follow one). */
export const page = { assign: (url: string) => window.location.assign(url) };

/** Cloudflare Access's session ran out: the admin API answered with its sign-in, not with data. */
export class AccessExpiredError extends ApiError {
  constructor(
    status: number,
    /** The page is on its way to Cloudflare's sign-in. */
    readonly signingIn: boolean,
  ) {
    super(status, 'UNAUTHORIZED', 'Admin access expired');
  }
}

/**
 * The admin API client (PRD §13.4). Cloudflare Access sits in front of /api/admin in production:
 * when its session expires, requests come back as a redirect or a non-JSON 401/403. The page then
 * goes to Access with a full navigation, so it can ask for the one-time code again: an admin page
 * to /admin, Home's quick-term panel to QUICK_TERM_SIGN_IN, which brings it back with the panel open,
 * and a practice's "Fix this card" to PRACTICE_SIGN_IN, back to the practice. Outside the admin area
 * at most once a minute, so a sign-in that doesn't take never loops.
 */
export function onAccessExpired(): boolean {
  if (isAdminPath(window.location.pathname)) {
    page.assign('/admin');
    return true;
  }
  try {
    const tried = Number(window.sessionStorage.getItem(SIGN_IN_TRIED_KEY) ?? 0);
    if (Date.now() - tried < 60_000) return false;
    window.sessionStorage.setItem(SIGN_IN_TRIED_KEY, String(Date.now()));
  } catch {
    // no storage: go anyway
  }
  page.assign(
    window.location.pathname.startsWith('/practice') ? PRACTICE_SIGN_IN : QUICK_TERM_SIGN_IN,
  );
  return true;
}

async function adminRequest<S extends z.ZodType>(
  path: string,
  schema: S,
  init: RequestInit = {},
): Promise<z.infer<S>> {
  const res = await fetch(`/api/admin${path}`, {
    credentials: 'same-origin',
    // Access's redirect to its sign-in (another site) comes back as such, not as a failed request.
    redirect: 'manual',
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
  });
  const isJson = (res.headers.get('Content-Type') ?? '').includes('application/json');
  if (
    res.type === 'opaqueredirect' ||
    res.redirected ||
    (!isJson && (res.status === 401 || res.status === 403))
  ) {
    throw new AccessExpiredError(res.status, onAccessExpired());
  }
  const body: unknown = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const parsed = errorResponseSchema.safeParse(body);
    if (parsed.success) {
      const { code, message, details } = parsed.data.error;
      throw new ApiError(res.status, code, message, details);
    }
    throw new ApiError(res.status, 'INTERNAL', `Request failed (${res.status})`);
  }
  return schema.parse(body);
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      if (value !== '') search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

const ok = z.object({ ok: z.literal(true) });

export const adminApi = {
  stats: () => adminRequest('/stats', adminStatsSchema),
  usage: () => adminRequest('/usage', adminUsageSchema),
  learners: () => adminRequest('/learners', adminLearnersSchema),
  backups: () => adminRequest('/backups', adminBackupsSchema),
  /** Only the Backups page: whole-table counts. */
  backupsLive: () => adminRequest('/backups/live', adminBackupsLiveSchema),
  storage: () => adminRequest('/storage', adminStorageSchema),
  /** Measures the database by type now (at most once in 10 minutes, D-294). */
  measureStorage: () => adminRequest('/storage/measure', adminStorageSchema, json('POST', {})),
  secrets: () => adminRequest('/secrets', adminSecretsSchema),
  usageDetails: (q: AdminUsageDetailsQuery) =>
    adminRequest(`/usage/details${query(q)}`, adminUsageDetailsSchema),
  logs: (q: AdminLogsQuery) => adminRequest(`/logs${query(q)}`, adminLogsSchema),

  terms: (q: AdminTermListQuery) => adminRequest(`/terms${query(q)}`, adminTermListResponseSchema),
  term: (id: string) => adminRequest(`/terms/${id}`, adminTermSchema),
  createTerm: (body: AdminTermCreate) =>
    adminRequest('/terms', adminTermSchema, json('POST', body)),
  /** The term editor's one Save: the term and its meanings together (D-242). */
  saveTerm: (id: string, body: AdminTermSave) =>
    adminRequest(`/terms/${id}`, adminTermSchema, json('PUT', body)),
  deleteTerm: (id: string) => adminRequest(`/terms/${id}`, ok, { method: 'DELETE' }),
  approveTerm: (id: string) =>
    adminRequest(`/terms/${id}/approve`, adminTermSchema, json('POST', {})),
  /** The "Is it one of these?" guard: a term by text, with its meanings. */
  lookup: (lang: string, text: string) =>
    adminRequest(
      `/terms/lookup${query({ lang, text })}`,
      z.object({ term: termMeaningsBriefSchema.nullable() }),
    ),
  bulkTopics: (body: { termIds: string[]; add?: number; remove?: number }) =>
    adminRequest('/terms/topics', bulkTopicsResponseSchema, json('POST', body)),

  /** The Meanings list (D-289): every meaning with its warnings. */
  meanings: (q: MeaningListQuery) => adminRequest(`/meanings${query(q)}`, meaningListSchema),
  /** The Resolve page (D-288): the meanings around a term, read and saved together. */
  meaningsAround: (termId: string) =>
    adminRequest(`/meanings/around/${termId}`, meaningGroupSchema),
  saveMeaningsAround: (termId: string, body: MeaningGroupSave) =>
    adminRequest(`/meanings/around/${termId}`, meaningGroupSchema, json('PUT', body)),

  /** Links an existing meaning to a term (the "Is it one of these?" guard). */
  addMeaning: (termId: string, meaningId?: string) =>
    adminRequest(
      `/terms/${termId}/meanings`,
      adminTermSchema,
      json('POST', meaningId ? { meaningId } : {}),
    ),

  /** Quick terms (D-274): typed in a hurry, made into terms later. */
  quickTerms: () => adminRequest('/quick-terms', quickTermListSchema),
  addQuickTerm: (body: QuickTermCreate) =>
    adminRequest('/quick-terms', quickTermSchema, json('POST', body)),
  updateQuickTerm: (id: string, body: QuickTermUpdate) =>
    adminRequest(`/quick-terms/${id}`, quickTermSchema, json('PATCH', body)),
  /** `keepalive` when the page hides (its Undo is over then). */
  deleteQuickTerm: (id: string, keepalive = false) =>
    adminRequest(`/quick-terms/${id}`, ok, { method: 'DELETE', keepalive }),

  /** The term's ready card as it is now (D-281): a practice shows a card fixed from it. */
  termCard: (termId: string, langTarget: string) =>
    adminRequest(
      `/terms/${termId}/card?${new URLSearchParams({ langTarget })}`,
      adminCardResponseSchema,
    ),
  /** Cards to fix (D-281): flagged in a practice, fixed later in the editor. */
  cardFlags: () => adminRequest('/card-flags', cardFlagListSchema),
  saveCardFlag: (termId: string, langTarget: string, body: CardFlagSave) =>
    adminRequest(`/card-flags/${termId}/${langTarget}`, cardFlagSchema, json('PUT', body)),
  /** `keepalive` when the page hides (its Undo is over then). */
  deleteCardFlag: (termId: string, langTarget: string, keepalive = false) =>
    adminRequest(`/card-flags/${termId}/${langTarget}`, ok, { method: 'DELETE', keepalive }),

  /** A meaning warning marked "Reviewed" (D-290), and taken back. */
  reviewWarning: (key: string) =>
    adminRequest(`/meanings/reviews/${encodeURIComponent(key)}`, ok, json('PUT', {})),
  unreviewWarning: (key: string) =>
    adminRequest(`/meanings/reviews/${encodeURIComponent(key)}`, ok, { method: 'DELETE' }),

  trash: () => adminRequest('/trash', trashListResponseSchema),
  restore: (id: string) => adminRequest(`/trash/${id}/restore`, ok, json('POST', {})),
  purge: (id: string) => adminRequest(`/trash/${id}`, ok, json('DELETE', { confirm: 'PURGE' })),

  topics: () => adminRequest('/topics', adminTopicListSchema),
  /** Without the term counts (which read every term): for the editor and the filters. */
  topicNames: () => adminRequest('/topics/names', adminTopicNameListSchema),
  createTopic: (body: { slug: string; name: string; nameHe?: string }) =>
    adminRequest('/topics', adminTopicSchema, json('POST', body)),
  patchTopic: (
    id: number,
    body: {
      slug?: string;
      name?: string;
      nameHe?: string;
      isActive?: boolean;
      excludesTopicId?: number | null;
    },
  ) => adminRequest(`/topics/${id}`, adminTopicSchema, json('PATCH', body)),
  deleteTopic: (id: number) => adminRequest(`/topics/${id}`, ok, { method: 'DELETE' }),
  reorderTopics: (ids: number[]) =>
    adminRequest('/topics/order', adminTopicListSchema, json('PUT', { ids })),

  languages: () => adminRequest('/languages', adminLanguageListSchema),
  setLanguageActive: (code: string, isActive: boolean) =>
    adminRequest(`/languages/${code}`, adminLanguageListSchema, json('PATCH', { isActive })),
  setDirection: (body: DirectionSwitch) =>
    adminRequest('/languages/directions', adminLanguageListSchema, json('PUT', body)),
  /** Deletes an inactive language nothing uses (D-295). */
  deleteLanguage: (code: string) =>
    adminRequest(`/languages/${code}`, adminLanguageListSchema, { method: 'DELETE' }),
  createLanguage: (body: LanguageCreate) =>
    adminRequest('/languages', adminLanguageListSchema, json('POST', body)),
  /** Rename, or change its card labels (D-229). */
  updateLanguage: (
    code: string,
    body: {
      name: string;
      nativeName: string;
      nameHe: string;
      labels: Record<CardLabelKey, string>;
    },
  ) => adminRequest(`/languages/${code}`, adminLanguageListSchema, json('PATCH', body)),

  users: (q: { q?: string; cursor?: string }) =>
    adminRequest(`/users${query(q)}`, adminUserListResponseSchema),
  patchUser: (id: string, body: AdminUserPatch) =>
    adminRequest(`/users/${encodeURIComponent(id)}`, adminUserSchema, json('PATCH', body)),

  settings: () => adminRequest('/settings', settingsSchema),
  saveSettings: (body: SettingsUpdate) =>
    adminRequest('/settings', settingsSchema, json('PUT', body)),

  audit: (q: AuditQuery) => adminRequest(`/audit${query(q)}`, auditListResponseSchema),

  /** Multipart upload (the browser sets the boundary). */
  importCsv: (file: File, options: { dryRun: boolean; createMissingTopics: boolean }) => {
    const form = new FormData();
    form.append('file', file);
    return adminRequest(`/import${query(options)}`, importReportSchema, {
      method: 'POST',
      body: form,
    });
  },
};

/** The `details` of a validation error, as `{ path: message }`. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError) || !Array.isArray(error.details)) return {};
  const out: Record<string, string> = {};
  for (const d of error.details as { path?: unknown; message?: unknown }[]) {
    if (typeof d.path === 'string' && typeof d.message === 'string') out[d.path] ??= d.message;
  }
  return out;
}

/**
 * The terms a same-letters refusal names (D-269): one set of letters is either one term without
 * vowels or only terms with vowels. Each is linked so the admin can open it.
 */
export function sameLettersTerms(error: unknown): { termId: string; text: string }[] {
  if (!(error instanceof ApiError)) return [];
  const d = error.details as { reason?: unknown; terms?: unknown } | undefined;
  if (d?.reason !== 'same-letters' || !Array.isArray(d.terms)) return [];
  return (d.terms as { termId?: unknown; text?: unknown }[]).flatMap((t) =>
    typeof t.termId === 'string' && typeof t.text === 'string'
      ? [{ termId: t.termId, text: t.text }]
      : [],
  );
}

export function errorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  // The server's message is often the first field's own: don't say it twice.
  const fields = Object.values(fieldErrors(error)).filter((m) => m !== error.message);
  return fields.length > 0 ? `${error.message}: ${fields.join('; ')}` : error.message;
}
