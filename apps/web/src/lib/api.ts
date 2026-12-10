import {
  deleteKnownResponseSchema,
  deleteSavedResponseSchema,
  errorResponseSchema,
  homeResponseSchema,
  versionResponseSchema,
  knownListResponseSchema,
  meResponseSchema,
  practiceCountsSchema,
  practiceProgressResponseSchema,
  restoreKnownResponseSchema,
  savedListResponseSchema,
  socialSignInResponseSchema,
  startPracticeResponseSchema,
  type ErrorCode,
  type PracticeProgressRequest,
  type RestoreKnownRequest,
  type SocialSignInRequest,
  type StartPracticeRequest,
  type TermListQuery,
} from '@myvocab/contracts';
import { z } from 'zod';

/** An error response from /api, in the shared shape (PRD §12). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

async function request<S extends z.ZodType>(
  path: string,
  schema: S,
  init: RequestInit = {},
): Promise<z.infer<S>> {
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { Accept: 'application/json', ...init.headers },
  });
  const body: unknown = await res.json().catch(() => null);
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

function json(method: string, body: unknown, extra: RequestInit = {}): RequestInit {
  return {
    ...extra,
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

const okSchema = z.object({ ok: z.literal(true) });

function listQuery(q: TermListQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(q)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.toString();
}

export const api = {
  /** Everything the home page needs, in one request (PRD §12.1). */
  home: (direction?: { langSource: string; langTarget: string }) =>
    request(`/home${direction ? `?${new URLSearchParams(direction)}` : ''}`, homeResponseSchema),
  /** Every count for another direction (D-064). */
  counts: (langSource: string, langTarget: string) =>
    request(
      `/practices/counts?${new URLSearchParams({ langSource, langTarget })}`,
      practiceCountsSchema,
    ),
  /** The version deployed now (D-163). */
  version: () => request('/version', versionResponseSchema),
  startPractice: (body: StartPracticeRequest) =>
    request('/practices', startPracticeResponseSchema, json('POST', body)),

  // Current user (PRD §12.2)
  me: () => request('/me', meResponseSchema),
  deleteMe: () => request('/me', okSchema, json('DELETE', { confirm: 'DELETE' })),
  signInSocial: (body: SocialSignInRequest) =>
    request('/auth/sign-in/social', socialSignInResponseSchema, json('POST', body)),
  signOut: () => request('/auth/sign-out', z.unknown(), json('POST', {})),

  /** A practice's known marks and saves, in one request (D-137); `keepalive` when the page hides. */
  practiceProgress: (body: PracticeProgressRequest, keepalive = false) =>
    request(
      '/me/practice-progress',
      practiceProgressResponseSchema,
      json('POST', body, { keepalive }),
    ),

  // Known terms (PRD §12.3)
  knownList: (q: TermListQuery) => request(`/me/known?${listQuery(q)}`, knownListResponseSchema),
  /** "Return to practices" for one direction (D-028). */
  removeKnown: (termId: string, langTarget: string) =>
    request(
      `/me/known/${termId}?${new URLSearchParams({ langTarget })}`,
      deleteKnownResponseSchema,
      { method: 'DELETE' },
    ),
  /** `keepalive` when the page hides. */
  restoreKnown: (body: RestoreKnownRequest, keepalive = false) =>
    request('/me/known/restore', restoreKnownResponseSchema, {
      ...json('POST', body),
      keepalive,
    }),

  // Saved cards (FR-L80–86)
  savedList: (q: TermListQuery) => request(`/me/saved?${listQuery(q)}`, savedListResponseSchema),
  /** `keepalive` when the page hides. */
  removeSaved: (termId: string, langTarget: string, keepalive = false) =>
    request(
      `/me/saved/${termId}?${new URLSearchParams({ langTarget })}`,
      deleteSavedResponseSchema,
      { method: 'DELETE', keepalive },
    ),
};
