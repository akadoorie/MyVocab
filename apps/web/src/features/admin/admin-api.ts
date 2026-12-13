import {
  adminLanguageListSchema,
  adminStatsSchema,
  adminUsageSchema,
  adminLearnersSchema,
  adminTermListResponseSchema,
  adminTermSchema,
  adminTopicListSchema,
  adminTopicSchema,
  adminUserListResponseSchema,
  adminUserSchema,
  auditListResponseSchema,
  adminBackupsSchema,
  adminSecretsSchema,
  adminLogsSchema,
  adminUsageDetailsSchema,
  bulkTopicsResponseSchema,
  errorResponseSchema,
  importReportSchema,
  settingsSchema,
  termMeaningsBriefSchema,
  trashListResponseSchema,
  uuidSchema,
  type AdminTermCreate,
  type AdminTermListQuery,
  type AdminTermPatch,
  type AdminTermSave,
  type AdminLogsQuery,
  type AdminUsageDetailsQuery,
  type AdminUserPatch,
  type AuditQuery,
  type DirectionSwitch,
  type LanguageCreate,
  type NewMeaning,
  type SettingsUpdate,
} from '@myvocab/contracts';
import type { CardLabelKey } from '@myvocab/core';
import { z } from 'zod';
import { ApiError } from '../../lib/api';

/**
 * The admin API client (PRD §13.4). Cloudflare Access sits in front of /api/admin in production:
 * when its session expires, requests come back as a redirect or a non-JSON 401/403. The client then
 * reloads /admin with a full navigation so Access can ask for the one-time code again.
 */
export function onAccessExpired(): void {
  window.location.assign('/admin');
}

async function adminRequest<S extends z.ZodType>(
  path: string,
  schema: S,
  init: RequestInit = {},
): Promise<z.infer<S>> {
  const res = await fetch(`/api/admin${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
  });
  const isJson = (res.headers.get('Content-Type') ?? '').includes('application/json');
  if (res.redirected || (!isJson && (res.status === 401 || res.status === 403))) {
    onAccessExpired();
    throw new ApiError(res.status, 'UNAUTHORIZED', 'Admin access expired');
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
  secrets: () => adminRequest('/secrets', adminSecretsSchema),
  usageDetails: (q: AdminUsageDetailsQuery) =>
    adminRequest(`/usage/details${query(q)}`, adminUsageDetailsSchema),
  logs: (q: AdminLogsQuery) => adminRequest(`/logs${query(q)}`, adminLogsSchema),

  terms: (q: AdminTermListQuery) => adminRequest(`/terms${query(q)}`, adminTermListResponseSchema),
  term: (id: string) => adminRequest(`/terms/${id}`, adminTermSchema),
  createTerm: (body: AdminTermCreate) =>
    adminRequest('/terms', adminTermSchema, json('POST', body)),
  patchTerm: (id: string, body: AdminTermPatch) =>
    adminRequest(`/terms/${id}`, adminTermSchema, json('PATCH', body)),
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

  // A term's meanings
  addMeaning: (termId: string, meaningId?: string) =>
    adminRequest(
      `/terms/${termId}/meanings`,
      adminTermSchema,
      json('POST', meaningId ? { meaningId } : {}),
    ),
  /** A new meaning with all its content, saved in one step (D-148). */
  addNewMeaning: (termId: string, meaning: NewMeaning) =>
    adminRequest(`/terms/${termId}/meanings`, adminTermSchema, json('POST', { meaning })),
  orderMeanings: (termId: string, meaningIds: string[]) =>
    adminRequest(`/terms/${termId}/meanings/order`, adminTermSchema, json('PUT', { meaningIds })),
  patchTermMeaning: (
    termId: string,
    meaningId: string,
    body: { version: number; hints?: string[]; otherSynonyms?: string[] },
  ) => adminRequest(`/terms/${termId}/meanings/${meaningId}`, adminTermSchema, json('PATCH', body)),
  removeMeaning: (termId: string, meaningId: string) =>
    adminRequest(`/terms/${termId}/meanings/${meaningId}`, adminTermSchema, { method: 'DELETE' }),

  // Meanings
  patchMeaning: (
    meaningId: string,
    body: { version: number; glosses: Record<string, string | null> },
  ) =>
    adminRequest(
      `/meanings/${meaningId}`,
      z.object({ termIds: z.array(uuidSchema) }),
      json('PATCH', body),
    ),
  addMeaningTerm: (meaningId: string, body: { lang: string; text: string }) =>
    adminRequest(
      `/meanings/${meaningId}/terms`,
      z.object({ termId: uuidSchema, created: z.boolean() }),
      json('POST', body),
    ),
  orderMeaningTerms: (meaningId: string, lang: string, termIds: string[]) =>
    adminRequest(`/meanings/${meaningId}/terms/order`, ok, json('PUT', { lang, termIds })),
  removeMeaningTerm: (meaningId: string, termId: string) =>
    adminRequest(`/meanings/${meaningId}/terms/${termId}`, ok, { method: 'DELETE' }),

  trash: () => adminRequest('/trash', trashListResponseSchema),
  restore: (id: string) => adminRequest(`/trash/${id}/restore`, ok, json('POST', {})),
  purge: (id: string) => adminRequest(`/trash/${id}`, ok, json('DELETE', { confirm: 'PURGE' })),

  topics: () => adminRequest('/topics', adminTopicListSchema),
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
  createLanguage: (body: LanguageCreate) =>
    adminRequest('/languages', adminLanguageListSchema, json('POST', body)),
  /** Rename, or change its card labels (D-229). */
  updateLanguage: (
    code: string,
    body: { name: string; nativeName: string; labels: Record<CardLabelKey, string> },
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
