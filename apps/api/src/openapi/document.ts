import {
  addMeaningSchema,
  addMeaningTermSchema,
  adminLanguageListSchema,
  adminLearnersSchema,
  adminBackupsLiveSchema,
  adminBackupsSchema,
  adminStorageSchema,
  storageReportSchema,
  adminSecretsSchema,
  adminLogsQuerySchema,
  adminUsageDetailsQuerySchema,
  adminUsageDetailsSchema,
  adminLogsSchema,
  backupReportSchema,
  adminStatsSchema,
  adminUsageSchema,
  adminTermCreateSchema,
  adminTermListQuerySchema,
  adminTermListResponseSchema,
  adminTermPatchSchema,
  adminTermSaveSchema,
  adminTermSchema,
  adminTopicListSchema,
  adminTopicNameListSchema,
  adminTopicSchema,
  adminUserListQuerySchema,
  adminUserListResponseSchema,
  adminUserPatchSchema,
  adminUserSchema,
  auditListResponseSchema,
  auditQuerySchema,
  bulkTopicsResponseSchema,
  bulkTopicsSchema,
  countsQuerySchema,
  deleteKnownResponseSchema,
  deleteMeRequestSchema,
  deleteSavedResponseSchema,
  directionQuerySchema,
  errorResponseSchema,
  healthResponseSchema,
  versionResponseSchema,
  homeResponseSchema,
  importQuerySchema,
  importReportSchema,
  intIdSchema,
  knownListResponseSchema,
  langCodeSchema,
  langTargetQuerySchema,
  languageCreateSchema,
  languagePatchSchema,
  directionSwitchSchema,
  meaningOrderSchema,
  meaningGroupSaveSchema,
  meaningListQuerySchema,
  meaningWarningKeySchema,
  meaningListSchema,
  meaningGroupSchema,
  meaningPatchSchema,
  meaningTermsOrderSchema,
  meResponseSchema,
  practiceCountsSchema,
  practiceProgressRequestSchema,
  practiceProgressResponseSchema,
  purgeRequestSchema,
  quickTermCreateSchema,
  cardFlagListSchema,
  cardFlagParamsSchema,
  cardFlagSaveSchema,
  cardFlagSchema,
  adminCardQuerySchema,
  adminCardResponseSchema,
  quickTermListSchema,
  quickTermSchema,
  quickTermUpdateSchema,
  restoreKnownRequestSchema,
  restoreKnownResponseSchema,
  savedListResponseSchema,
  settingsSchema,
  settingsUpdateSchema,
  startPracticeRequestSchema,
  startPracticeResponseSchema,
  termListQuerySchema,
  termMeaningPatchSchema,
  termMeaningsBriefSchema,
  topicCreateSchema,
  topicOrderSchema,
  topicPatchSchema,
  trashListResponseSchema,
  uuidSchema,
} from '@myvocab/contracts';
import { z } from 'zod';
import { APP_VERSION } from '../version';

/**
 * The OpenAPI 3.1 document behind Swagger (/api/admin/docs), built from the same Zod contracts the
 * routes validate with, using Zod's own JSON Schema export. A test checks that every route of the
 * app is listed here, so the two can't drift apart.
 */

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Endpoint = {
  method: Method;
  /** OpenAPI style: `/api/admin/terms/{id}`. */
  path: string;
  tag: string;
  summary: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  /** A multipart file upload instead of a JSON body. */
  upload?: boolean;
  response?: z.ZodType;
  /** Plain text or CSV responses. */
  responseType?: string;
  status?: number;
};

const ok = z.object({ ok: z.literal(true) });
const uuidParam = z.object({ id: uuidSchema });
const idParam = z.object({ id: intIdSchema });
const termParam = z.object({ termId: uuidSchema });

/** Every endpoint of the app (PRD §12). Better Auth's and the test-only endpoints are left out. */
export const ENDPOINTS: readonly Endpoint[] = [
  {
    method: 'get',
    path: '/api/health',
    tag: 'Public',
    summary: 'Health and version',
    response: healthResponseSchema,
  },
  {
    method: 'get',
    path: '/api/version',
    tag: 'Public',
    summary: 'The deployed version (null when not set)',
    response: versionResponseSchema,
  },
  {
    method: 'get',
    path: '/api/home',
    tag: 'Public',
    summary: 'Everything the home page needs, in one request',
    query: directionQuerySchema,
    response: homeResponseSchema,
  },
  {
    method: 'get',
    path: '/api/practices/counts',
    tag: 'Public',
    summary: 'Playable cards for one direction (all, sample, saved, per topic)',
    query: countsQuerySchema,
    response: practiceCountsSchema,
  },
  {
    method: 'post',
    path: '/api/practices',
    tag: 'Public',
    summary: 'Start a practice (guests need a Turnstile token)',
    body: startPracticeRequestSchema,
    response: startPracticeResponseSchema,
  },

  {
    method: 'get',
    path: '/api/me',
    tag: 'Learner',
    summary: 'The signed-in user, or null',
    response: meResponseSchema,
  },
  {
    method: 'delete',
    path: '/api/me',
    tag: 'Learner',
    summary: 'Delete my account and all my data',
    body: deleteMeRequestSchema,
    response: ok,
  },
  {
    method: 'post',
    path: '/api/me/practice-progress',
    tag: 'Learner',
    summary: "A practice's known marks and saves, in one request",
    body: practiceProgressRequestSchema,
    response: practiceProgressResponseSchema,
  },
  {
    method: 'get',
    path: '/api/me/known',
    tag: 'Learner',
    summary: 'My known terms (cursor paging)',
    query: termListQuerySchema,
    response: knownListResponseSchema,
  },
  {
    method: 'post',
    path: '/api/me/known/restore',
    tag: 'Learner',
    summary: 'Return known terms to practices, by rows or by filter',
    body: restoreKnownRequestSchema,
    response: restoreKnownResponseSchema,
  },
  {
    method: 'delete',
    path: '/api/me/known/{termId}',
    tag: 'Learner',
    summary: 'Return one known term to practices, in one direction',
    params: termParam,
    query: langTargetQuerySchema,
    response: deleteKnownResponseSchema,
  },
  {
    method: 'get',
    path: '/api/me/saved',
    tag: 'Learner',
    summary: 'My saved cards (cursor paging)',
    query: termListQuerySchema,
    response: savedListResponseSchema,
  },
  {
    method: 'delete',
    path: '/api/me/saved/{termId}',
    tag: 'Learner',
    summary: 'Remove a saved card',
    params: termParam,
    query: langTargetQuerySchema,
    response: deleteSavedResponseSchema,
  },

  {
    method: 'get',
    path: '/api/admin/stats',
    tag: 'Admin: dashboard',
    summary: 'Dashboard counts',
    response: adminStatsSchema,
  },
  {
    method: 'get',
    path: '/api/admin/usage',
    tag: 'Admin: dashboard',
    summary: 'Usage meters: Cloudflare account totals against the plan limits',
    response: adminUsageSchema,
  },
  {
    method: 'get',
    path: '/api/admin/usage/details',
    tag: 'Admin: dashboard',
    summary:
      'Usage details: API calls by route, burst-limit refusals, the costliest database statements',
    query: adminUsageDetailsQuerySchema,
    response: adminUsageDetailsSchema,
  },
  {
    method: 'get',
    path: '/api/admin/learners',
    tag: 'Admin: dashboard',
    summary: 'Learner statistics: daily counts and the most and least known terms',
    response: adminLearnersSchema,
  },
  {
    method: 'get',
    path: '/api/admin/backups',
    tag: 'Admin: dashboard',
    summary: 'Backups: the last content, full and restore-test runs, and the oldest restore point',
    response: adminBackupsSchema,
  },
  {
    method: 'get',
    path: '/api/admin/backups/live',
    tag: 'Admin: dashboard',
    summary: "Backups: each content table's rows now (the Backups page only: whole-table counts)",
    response: adminBackupsLiveSchema,
  },
  {
    method: 'get',
    path: '/api/admin/storage',
    tag: 'Admin: dashboard',
    summary: 'Storage: the database by type and the GitHub repositories, against their limits',
    response: adminStorageSchema,
  },
  {
    method: 'post',
    path: '/api/admin/storage/measure',
    tag: 'Admin: dashboard',
    summary:
      'Measure the database by type now (at most once in 10 minutes); returns the Storage page',
    response: adminStorageSchema,
  },
  {
    method: 'get',
    path: '/api/admin/secrets',
    tag: 'Admin: dashboard',
    summary: 'Secrets: whether each is set and, for tokens, when it expires (values never shown)',
    response: adminSecretsSchema,
  },
  {
    method: 'get',
    path: '/api/admin/logs',
    tag: 'Admin: dashboard',
    summary:
      "Logs: the Worker's recent log lines from Cloudflare (no content), or one request's by cf-ray",
    query: adminLogsQuerySchema,
    response: adminLogsSchema,
  },
  {
    method: 'post',
    path: '/api/internal/backups',
    tag: 'Internal',
    summary:
      'A backup run, reported by the backup workflow (signed: X-Report-Timestamp, X-Report-Signature)',
    body: backupReportSchema,
  },
  {
    method: 'post',
    path: '/api/internal/storage',
    tag: 'Internal',
    summary:
      'The GitHub repositories’ sizes, reported daily by the backup workflow (signed like a backup run)',
    body: storageReportSchema,
  },
  {
    method: 'get',
    path: '/api/admin/terms',
    tag: 'Admin: terms',
    summary: 'Terms list (filters, cursor paging)',
    query: adminTermListQuerySchema,
    response: adminTermListResponseSchema,
  },
  {
    method: 'post',
    path: '/api/admin/terms',
    tag: 'Admin: terms',
    summary: 'Create a term (New term), optionally with its first meaning',
    body: adminTermCreateSchema,
    response: adminTermSchema,
    status: 201,
  },
  {
    method: 'get',
    path: '/api/admin/terms/lookup',
    tag: 'Admin: terms',
    summary: 'Find a term by text, with its meanings ("Is it one of these?")',
    query: z.object({ lang: langCodeSchema, text: z.string().min(1).max(2000) }),
    response: z.object({ term: termMeaningsBriefSchema.nullable() }),
  },
  {
    method: 'post',
    path: '/api/admin/terms/topics',
    tag: 'Admin: terms',
    summary: 'Add or remove a topic for many terms',
    body: bulkTopicsSchema,
    response: bulkTopicsResponseSchema,
  },
  {
    method: 'get',
    path: '/api/admin/terms/{id}',
    tag: 'Admin: terms',
    summary: 'One term, with its meanings',
    params: uuidParam,
    response: adminTermSchema,
  },
  {
    method: 'patch',
    path: '/api/admin/terms/{id}',
    tag: 'Admin: terms',
    summary: "Edit a term's own fields (with its version)",
    params: uuidParam,
    body: adminTermPatchSchema,
    response: adminTermSchema,
  },
  {
    method: 'put',
    path: '/api/admin/terms/{id}',
    tag: 'Admin: terms',
    summary: 'Save a term and its meanings in one step, or not at all (with their versions)',
    params: uuidParam,
    body: adminTermSaveSchema,
    response: adminTermSchema,
  },
  {
    method: 'get',
    path: '/api/admin/terms/{id}/card',
    tag: 'Admin: terms',
    summary: "The term's ready card in one direction, as it is now; null when not playable (D-281)",
    params: uuidParam,
    query: adminCardQuerySchema,
    response: adminCardResponseSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/terms/{id}',
    tag: 'Admin: terms',
    summary: 'Move a term to Trash',
    params: uuidParam,
    response: ok,
  },
  {
    method: 'post',
    path: '/api/admin/terms/{id}/approve',
    tag: 'Admin: terms',
    summary: 'Approve a term and the awaiting terms linked to it',
    params: uuidParam,
    response: adminTermSchema,
  },
  {
    method: 'post',
    path: '/api/admin/terms/{id}/meanings',
    tag: 'Admin: meanings',
    summary: 'Add a new meaning to a term, or join an existing one',
    params: uuidParam,
    body: addMeaningSchema,
    response: adminTermSchema,
    status: 201,
  },
  {
    method: 'put',
    path: '/api/admin/terms/{id}/meanings/order',
    tag: 'Admin: meanings',
    summary: "Order a term's meanings",
    params: uuidParam,
    body: meaningOrderSchema,
    response: adminTermSchema,
  },
  {
    method: 'patch',
    path: '/api/admin/terms/{id}/meanings/{meaningId}',
    tag: 'Admin: meanings',
    summary: "A term's hints and other synonyms in one meaning",
    params: z.object({ id: uuidSchema, meaningId: uuidSchema }),
    body: termMeaningPatchSchema,
    response: adminTermSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/terms/{id}/meanings/{meaningId}',
    tag: 'Admin: meanings',
    summary: 'Take a meaning off a term (a meaning with no term left is removed)',
    params: z.object({ id: uuidSchema, meaningId: uuidSchema }),
    response: adminTermSchema,
  },
  {
    method: 'get',
    path: '/api/admin/meanings',
    tag: 'Admin: meanings',
    summary: 'Every meaning with its warnings, warnings first (50 at a time)',
    query: meaningListQuerySchema,
    response: meaningListSchema,
  },
  {
    method: 'put',
    path: '/api/admin/meanings/reviews/{key}',
    tag: 'Admin: meanings',
    summary:
      'Mark a warning "Reviewed": not a problem, until what it was found from changes (404: no such warning now)',
    params: z.object({ key: meaningWarningKeySchema }),
    response: ok,
  },
  {
    method: 'delete',
    path: '/api/admin/meanings/reviews/{key}',
    tag: 'Admin: meanings',
    summary: 'Take a "Reviewed" mark back: the warning shows again',
    params: z.object({ key: meaningWarningKeySchema }),
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/meanings/around/{id}',
    tag: 'Admin: meanings',
    summary:
      "The meanings around a term: its own and those of the terms on them (at most 12), with every term's data",
    params: uuidParam,
    response: meaningGroupSchema,
  },
  {
    method: 'put',
    path: '/api/admin/meanings/around/{id}',
    tag: 'Admin: meanings',
    summary:
      'Save the meanings around a term as they should be, in one step or not at all (with their versions)',
    params: uuidParam,
    body: meaningGroupSaveSchema,
    response: meaningGroupSchema,
  },
  {
    method: 'patch',
    path: '/api/admin/meanings/{id}',
    tag: 'Admin: meanings',
    summary: "A meaning's glosses, with its version",
    params: uuidParam,
    body: meaningPatchSchema,
    response: z.object({ termIds: z.array(uuidSchema) }),
  },
  {
    method: 'post',
    path: '/api/admin/meanings/{id}/terms',
    tag: 'Admin: meanings',
    summary: 'Add a term to a meaning (found, or created with Card: No)',
    params: uuidParam,
    body: addMeaningTermSchema,
    response: z.object({ termId: uuidSchema, created: z.boolean() }),
    status: 201,
  },
  {
    method: 'put',
    path: '/api/admin/meanings/{id}/terms/order',
    tag: 'Admin: meanings',
    summary: "Order one language's terms on a meaning",
    params: uuidParam,
    body: meaningTermsOrderSchema,
    response: ok,
  },
  {
    method: 'delete',
    path: '/api/admin/meanings/{id}/terms/{termId}',
    tag: 'Admin: meanings',
    summary: 'Take a term off a meaning',
    params: z.object({ id: uuidSchema, termId: uuidSchema }),
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/trash',
    tag: 'Admin: Trash',
    summary: 'Terms in Trash',
    response: trashListResponseSchema,
  },
  {
    method: 'post',
    path: '/api/admin/trash/{id}/restore',
    tag: 'Admin: Trash',
    summary: 'Restore a term from Trash',
    params: uuidParam,
    response: ok,
  },
  {
    method: 'delete',
    path: '/api/admin/trash/{id}',
    tag: 'Admin: Trash',
    summary: 'Delete a term for good (typed confirmation)',
    params: uuidParam,
    body: purgeRequestSchema,
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/quick-terms',
    tag: 'Admin: quick terms',
    summary: 'Quick terms, newest first (D-274)',
    response: quickTermListSchema,
  },
  {
    method: 'post',
    path: '/api/admin/quick-terms',
    tag: 'Admin: quick terms',
    summary: 'Add a quick term (409: already in the list, or the list is full)',
    body: quickTermCreateSchema,
    response: quickTermSchema,
    status: 201,
  },
  {
    method: 'patch',
    path: '/api/admin/quick-terms/{id}',
    tag: 'Admin: quick terms',
    summary: 'Edit the text or the note of a quick term (D-277; 409: already in the list)',
    params: uuidParam,
    body: quickTermUpdateSchema,
    response: quickTermSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/quick-terms/{id}',
    tag: 'Admin: quick terms',
    summary: 'Remove a quick term',
    params: uuidParam,
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/card-flags',
    tag: 'Admin: cards to fix',
    summary: 'Cards flagged in a practice to fix later, newest first (D-281)',
    response: cardFlagListSchema,
  },
  {
    method: 'put',
    path: '/api/admin/card-flags/{termId}/{langTarget}',
    tag: 'Admin: cards to fix',
    summary: 'Flag a card, or change its note (409: the list is full)',
    params: cardFlagParamsSchema,
    body: cardFlagSaveSchema,
    response: cardFlagSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/card-flags/{termId}/{langTarget}',
    tag: 'Admin: cards to fix',
    summary: 'Remove the flag (the card is fixed)',
    params: cardFlagParamsSchema,
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/topics',
    tag: 'Admin: topics',
    summary: 'Topics, with how many terms each has',
    response: adminTopicListSchema,
  },
  {
    method: 'get',
    path: '/api/admin/topics/names',
    tag: 'Admin: topics',
    summary: 'Topics without their term counts (for the term editor and the filters)',
    response: adminTopicNameListSchema,
  },
  {
    method: 'post',
    path: '/api/admin/topics',
    tag: 'Admin: topics',
    summary: 'Create a topic',
    body: topicCreateSchema,
    response: adminTopicSchema,
    status: 201,
  },
  {
    method: 'put',
    path: '/api/admin/topics/order',
    tag: 'Admin: topics',
    summary: 'Order the topics',
    body: topicOrderSchema,
    response: adminTopicListSchema,
  },
  {
    method: 'patch',
    path: '/api/admin/topics/{id}',
    tag: 'Admin: topics',
    summary: 'Edit a topic',
    params: idParam,
    body: topicPatchSchema,
    response: adminTopicSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/topics/{id}',
    tag: 'Admin: topics',
    summary: 'Delete a topic no term uses',
    params: idParam,
    response: ok,
  },
  {
    method: 'get',
    path: '/api/admin/languages',
    tag: 'Admin: languages',
    summary: 'Languages',
    response: adminLanguageListSchema,
  },
  {
    method: 'post',
    path: '/api/admin/languages',
    tag: 'Admin: languages',
    summary: 'Add a language (inactive)',
    body: languageCreateSchema,
    response: adminLanguageListSchema,
    status: 201,
  },
  {
    method: 'patch',
    path: '/api/admin/languages/{code}',
    tag: 'Admin: languages',
    summary: 'Edit or switch a language',
    params: z.object({ code: langCodeSchema }),
    body: languagePatchSchema,
    response: adminLanguageListSchema,
  },
  {
    method: 'delete',
    path: '/api/admin/languages/{code}',
    tag: 'Admin: languages',
    summary: 'Delete an inactive language nothing uses',
    params: z.object({ code: langCodeSchema }),
    response: adminLanguageListSchema,
  },
  {
    method: 'put',
    path: '/api/admin/languages/directions',
    tag: 'Admin: languages',
    summary: 'Turn a practice direction on or off',
    body: directionSwitchSchema,
    response: adminLanguageListSchema,
  },
  {
    method: 'get',
    path: '/api/admin/users',
    tag: 'Admin: users',
    summary: 'Users (search, cursor paging)',
    query: adminUserListQuerySchema,
    response: adminUserListResponseSchema,
  },
  {
    method: 'patch',
    path: '/api/admin/users/{id}',
    tag: 'Admin: users',
    summary: 'Role, ban or saved-cards limit of a user',
    params: z.object({ id: z.string().min(1).max(200) }),
    body: adminUserPatchSchema,
    response: adminUserSchema,
  },
  {
    method: 'get',
    path: '/api/admin/settings',
    tag: 'Admin: settings',
    summary: 'Settings',
    response: settingsSchema,
  },
  {
    method: 'put',
    path: '/api/admin/settings',
    tag: 'Admin: settings',
    summary: 'Change settings',
    body: settingsUpdateSchema,
    response: settingsSchema,
  },
  {
    method: 'get',
    path: '/api/admin/import/template',
    tag: 'Admin: import',
    summary: 'The CSV template',
    responseType: 'text/csv',
  },
  {
    method: 'post',
    path: '/api/admin/import',
    tag: 'Admin: import',
    summary: 'Import a CSV file (dry run or commit)',
    query: importQuerySchema,
    upload: true,
    response: importReportSchema,
  },
  {
    method: 'get',
    path: '/api/admin/audit',
    tag: 'Admin: audit log',
    summary: 'Audit log (filters, cursor paging)',
    query: auditQuerySchema,
    response: auditListResponseSchema,
  },
  { method: 'get', path: '/api/admin/openapi.json', tag: 'Admin: docs', summary: 'This document' },
  {
    method: 'get',
    path: '/api/admin/docs',
    tag: 'Admin: docs',
    summary: 'Swagger UI',
    responseType: 'text/html',
  },
];

type JsonSchema = Record<string, unknown> & {
  properties?: Record<string, JsonSchema>;
  required?: string[];
};

const toSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    target: 'draft-2020-12',
  }) as JsonSchema;
  return rest;
};

function parameters(where: 'path' | 'query', schema: z.ZodObject | undefined) {
  if (!schema) return [];
  const json = toSchema(schema, 'input');
  return Object.entries(json.properties ?? {}).map(([name, s]) => ({
    name,
    in: where,
    required: where === 'path' || (json.required ?? []).includes(name),
    schema: s,
  }));
}

export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of ENDPOINTS) {
    const success = String(e.status ?? 200);
    const content = e.responseType
      ? { [e.responseType]: { schema: { type: 'string' } } }
      : {
          'application/json': {
            schema: e.response ? toSchema(e.response, 'output') : { type: 'object' },
          },
        };
    paths[e.path] ??= {};
    paths[e.path]![e.method] = {
      tags: [e.tag],
      summary: e.summary,
      parameters: [...parameters('path', e.params), ...parameters('query', e.query)],
      ...(e.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: toSchema(e.body, 'input') } },
            },
          }
        : {}),
      ...(e.upload
        ? {
            requestBody: {
              required: true,
              content: {
                'multipart/form-data': {
                  schema: {
                    type: 'object',
                    properties: { file: { type: 'string', format: 'binary' } },
                    required: ['file'],
                  },
                },
              },
            },
          }
        : {}),
      responses: {
        [success]: { description: 'OK', content },
        default: {
          description: 'Error',
          content: { 'application/json': { schema: toSchema(errorResponseSchema, 'output') } },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'FlipGloss API',
      version: APP_VERSION,
      description:
        'Every endpoint of the app. Admin endpoints need an admin session (and Cloudflare Access in production). Changes need the site Origin header and a JSON body.',
    },
    paths,
  };
}
