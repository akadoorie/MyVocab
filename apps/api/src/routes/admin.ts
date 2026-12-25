import {
  addMeaningSchema,
  addMeaningTermSchema,
  adminCardQuerySchema,
  adminTermCreateSchema,
  adminTermListQuerySchema,
  adminTermPatchSchema,
  adminTermSaveSchema,
  bulkTopicsSchema,
  cardFlagParamsSchema,
  cardFlagSaveSchema,
  meaningGroupSaveSchema,
  meaningListQuerySchema,
  meaningWarningKeySchema,
  meaningOrderSchema,
  meaningPatchSchema,
  meaningTermsOrderSchema,
  termMeaningPatchSchema,
  uuidSchema,
  adminUserListQuerySchema,
  adminUserPatchSchema,
  auditQuerySchema,
  adminLogsQuerySchema,
  adminUsageDetailsQuerySchema,
  topicCreateSchema,
  topicOrderSchema,
  topicPatchSchema,
  IMPORT_MAX_FILE_BYTES,
  importQuerySchema,
  langCodeSchema,
  languageCreateSchema,
  languagePatchSchema,
  directionSwitchSchema,
  purgeRequestSchema,
  quickTermCreateSchema,
  quickTermUpdateSchema,
  settingsUpdateSchema,
} from '@myvocab/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { parseOrThrow, readJson } from '../lib/validate';
import { adminKey, burstLimit } from '../middleware/burst-limit';
import { ValidationError } from '../middleware/errors';
import { requireAdmin } from '../middleware/require-admin';
import { docsPage } from '../openapi/docs-page';
import { openApiDocument } from '../openapi/document';
import { importTemplateCsv } from '../services/admin/import-template';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const uuidParam = z.object({ id: uuidSchema });
const termMeaningParams = z.object({ id: uuidSchema, meaningId: uuidSchema });
const meaningTermParams = z.object({ id: uuidSchema, termId: uuidSchema });
const lookupQuery = z.object({ lang: langCodeSchema, text: z.string().min(1).max(2000) }).strict();
const userIdParam = z.object({ id: z.string().min(1).max(200) });
const codeParam = z.object({ code: langCodeSchema });

/**
 * Admin API (PRD §12.4): both locks on every route (requireAdmin), strict input schemas, and an
 * audit entry in the same D1 batch as every change. No endpoint exports the database.
 */
export const adminRoutes = new Hono<AppEnv>()
  .use('*', requireAdmin)
  .use('*', burstLimit('RL_ADMIN', adminKey))

  // The version and when it was deployed are on /api/version (D-221).
  .get('/stats', async (c) => c.json(await c.get('container').admin.ops.stats()))

  // Usage meters (PRD §7.10, FR-A80): Cloudflare account totals against the plan's limits.
  .get('/usage', async (c) => c.json(await c.get('container').usage.report()))
  // Routes, burst refusals and the costliest database statements (FR-A84b–c, D-218).
  .get('/usage/details', async (c) => {
    const { range } = parseOrThrow(adminUsageDetailsQuerySchema, c.req.query());
    return c.json(await c.get('container').usage.details(range));
  })
  // Learner statistics (PRD §7.11, FR-A85): counts only.
  .get('/learners', async (c) => c.json(await c.get('container').learners.report()))
  .get('/backups', async (c) => c.json(await c.get('container').backups.report()))
  .get('/backups/live', async (c) => c.json(await c.get('container').backups.live()))
  // Storage (D-294): the database by type and the GitHub repositories, against their limits.
  .get('/storage', async (c) => c.json(await c.get('container').storage.report()))
  // Measures the database now (at most once in 10 minutes); a measurement, not a change: no audit.
  .post('/storage/measure', async (c) => c.json(await c.get('container').storage.measureNow()))
  // Secrets (D-223): what each is for and when it expires; values are never read back.
  .get('/secrets', async (c) => {
    const config = c.get('config') as unknown as Record<string, unknown>;
    const deployed = Date.parse(c.env.CF_VERSION_METADATA?.timestamp ?? '');
    const secrets = c.get('container').secrets({
      workerHas: (variable) => typeof config[variable] === 'string' && config[variable] !== '',
      deployedAt: Number.isNaN(deployed) ? null : deployed,
    });
    return c.json(await secrets.report());
  })
  // Worker logs (PRD §7.13, D-216): read from Cloudflare, content-free fields only.
  .get('/logs', async (c) => {
    const q = parseOrThrow(adminLogsQuerySchema, c.req.query());
    return c.json(await c.get('container').logs.report(q));
  })

  // Swagger (PRD §12.4): the document and the page, behind both admin locks.
  .get('/openapi.json', (c) => c.json(openApiDocument()))
  .get('/docs', (c) => {
    return c.html(docsPage(c.get('config').isProduction));
  })

  // Terms (FR-A10–14)
  .get('/terms', async (c) => {
    const filter = parseOrThrow(adminTermListQuerySchema, c.req.query());
    return c.json(await c.get('container').admin.terms.list(filter));
  })
  .post('/terms', async (c) => {
    const body = parseOrThrow(adminTermCreateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.terms.create(body, c.get('actor')), 201);
  })
  /** The "Is it one of these?" guard: a term by text, with its meanings, or null. */
  .get('/terms/lookup', async (c) => {
    const q = parseOrThrow(lookupQuery, c.req.query());
    return c.json({ term: await c.get('container').admin.terms.lookup(q.lang, q.text) });
  })
  .post('/terms/topics', async (c) => {
    const body = parseOrThrow(bulkTopicsSchema, await readJson(c.req));
    return c.json(
      await c
        .get('container')
        .admin.terms.bulkTopics(
          body.termIds,
          { add: body.add, remove: body.remove },
          c.get('actor'),
        ),
    );
  })
  .get('/terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    return c.json(await c.get('container').admin.terms.get(id));
  })
  /** The term's ready card now (D-281): a practice shows a card fixed from it at once. */
  .get('/terms/:id/card', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const { langTarget } = parseOrThrow(adminCardQuerySchema, c.req.query());
    return c.json({
      card: await c.get('container').admin.cardFlags.card({ termId: id, langTarget }),
    });
  })
  .patch('/terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(adminTermPatchSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.terms.update(id, body, c.get('actor')));
  })
  /** The term editor's one Save: the term and its meanings together (D-242). */
  .put('/terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(adminTermSaveSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.terms.save(id, body, c.get('actor')));
  })
  .delete('/terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    await c.get('container').admin.terms.trash(id, c.get('actor'));
    return c.json({ ok: true as const });
  })
  .post('/terms/:id/approve', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    return c.json(await c.get('container').admin.terms.approve(id, c.get('actor')));
  })

  // A term's meanings
  .post('/terms/:id/meanings', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(addMeaningSchema, await readJson(c.req));
    return c.json(
      await c
        .get('container')
        .admin.terms.addMeaning(id, body.meaningId, c.get('actor'), body.meaning),
      201,
    );
  })
  .put('/terms/:id/meanings/order', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(meaningOrderSchema, await readJson(c.req));
    return c.json(
      await c.get('container').admin.terms.orderMeanings(id, body.meaningIds, c.get('actor')),
    );
  })
  .patch('/terms/:id/meanings/:meaningId', async (c) => {
    const { id, meaningId } = parseOrThrow(termMeaningParams, c.req.param());
    const body = parseOrThrow(termMeaningPatchSchema, await readJson(c.req));
    return c.json(
      await c.get('container').admin.terms.patchTermMeaning(id, meaningId, body, c.get('actor')),
    );
  })
  .delete('/terms/:id/meanings/:meaningId', async (c) => {
    const { id, meaningId } = parseOrThrow(termMeaningParams, c.req.param());
    return c.json(
      await c.get('container').admin.terms.removeMeaning(id, meaningId, c.get('actor')),
    );
  })

  // The meanings around a term, read and saved together (the Resolve page, D-288)
  /** The Meanings list (D-289). */
  .get('/meanings', async (c) => {
    const q = parseOrThrow(meaningListQuerySchema, c.req.query());
    return c.json(await c.get('container').admin.meanings.list(q));
  })
  // A warning marked "Reviewed": not a problem (D-290); and taken back.
  .put('/meanings/reviews/:key', async (c) => {
    const key = parseOrThrow(meaningWarningKeySchema, c.req.param('key'));
    await c.get('container').admin.meanings.review(key, c.get('actor'));
    return c.json({ ok: true as const });
  })
  .delete('/meanings/reviews/:key', async (c) => {
    const key = parseOrThrow(meaningWarningKeySchema, c.req.param('key'));
    await c.get('container').admin.meanings.unreview(key, c.get('actor'));
    return c.json({ ok: true as const });
  })
  .get('/meanings/around/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    return c.json(await c.get('container').admin.meanings.around(id));
  })
  .put('/meanings/around/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(meaningGroupSaveSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.meanings.save(id, body, c.get('actor')));
  })
  // Meanings
  .patch('/meanings/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(meaningPatchSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.terms.patchMeaning(id, body, c.get('actor')));
  })
  .post('/meanings/:id/terms', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(addMeaningTermSchema, await readJson(c.req));
    return c.json(
      await c.get('container').admin.terms.addMeaningTerm(id, body, c.get('actor')),
      201,
    );
  })
  .put('/meanings/:id/terms/order', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(meaningTermsOrderSchema, await readJson(c.req));
    await c
      .get('container')
      .admin.terms.orderMeaningTerms(id, body.lang, body.termIds, c.get('actor'));
    return c.json({ ok: true as const });
  })
  .delete('/meanings/:id/terms/:termId', async (c) => {
    const { id, termId } = parseOrThrow(meaningTermParams, c.req.param());
    await c.get('container').admin.terms.removeMeaningTerm(id, termId, c.get('actor'));
    return c.json({ ok: true as const });
  })

  // Trash
  .get('/trash', async (c) => c.json(await c.get('container').admin.terms.listTrash()))
  .post('/trash/:id/restore', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    await c.get('container').admin.terms.restore(id, c.get('actor'));
    return c.json({ ok: true as const });
  })
  .delete('/trash/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    parseOrThrow(purgeRequestSchema, await readJson(c.req));
    await c.get('container').admin.terms.purge(id, c.get('actor'));
    return c.json({ ok: true as const });
  })

  // Quick terms (D-274): terms typed in a hurry, to define later.
  .get('/quick-terms', async (c) =>
    c.json({ quickTerms: await c.get('container').admin.quickTerms.list() }),
  )
  .post('/quick-terms', async (c) => {
    const body = parseOrThrow(quickTermCreateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.quickTerms.create(body, c.get('actor')), 201);
  })
  .patch('/quick-terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    const body = parseOrThrow(quickTermUpdateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.quickTerms.update(id, body, c.get('actor')));
  })
  .delete('/quick-terms/:id', async (c) => {
    const { id } = parseOrThrow(uuidParam, c.req.param());
    await c.get('container').admin.quickTerms.delete(id, c.get('actor'));
    return c.json({ ok: true as const });
  })

  // Cards to fix (D-281): flagged from a practice, fixed later in the term editor.
  .get('/card-flags', async (c) =>
    c.json({ cardFlags: await c.get('container').admin.cardFlags.list() }),
  )
  .put('/card-flags/:termId/:langTarget', async (c) => {
    const key = parseOrThrow(cardFlagParamsSchema, c.req.param());
    const body = parseOrThrow(cardFlagSaveSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.cardFlags.save(key, body, c.get('actor')));
  })
  .delete('/card-flags/:termId/:langTarget', async (c) => {
    const key = parseOrThrow(cardFlagParamsSchema, c.req.param());
    await c.get('container').admin.cardFlags.delete(key, c.get('actor'));
    return c.json({ ok: true as const });
  })

  // Topics
  .get('/topics', async (c) =>
    c.json({ topics: await c.get('container').admin.catalog.listTopics() }),
  )
  .get('/topics/names', async (c) =>
    c.json({ topics: await c.get('container').admin.catalog.listTopicNames() }),
  )
  .post('/topics', async (c) => {
    const body = parseOrThrow(topicCreateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.catalog.createTopic(body, c.get('actor')), 201);
  })
  .put('/topics/order', async (c) => {
    const { ids } = parseOrThrow(topicOrderSchema, await readJson(c.req));
    return c.json({
      topics: await c.get('container').admin.catalog.reorderTopics(ids, c.get('actor')),
    });
  })
  .patch('/topics/:id', async (c) => {
    const { id } = parseOrThrow(idParam, c.req.param());
    const body = parseOrThrow(topicPatchSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.catalog.updateTopic(id, body, c.get('actor')));
  })
  .delete('/topics/:id', async (c) => {
    const { id } = parseOrThrow(idParam, c.req.param());
    await c.get('container').admin.catalog.deleteTopic(id, c.get('actor'));
    return c.json({ ok: true as const });
  })

  // Languages
  .get('/languages', async (c) => c.json(await c.get('container').admin.catalog.listLanguages()))
  .post('/languages', async (c) => {
    const body = parseOrThrow(languageCreateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.catalog.createLanguage(body, c.get('actor')), 201);
  })
  .patch('/languages/:code', async (c) => {
    const { code } = parseOrThrow(codeParam, c.req.param());
    const patch = parseOrThrow(languagePatchSchema, await readJson(c.req));
    return c.json(
      await c.get('container').admin.catalog.updateLanguage(code, patch, c.get('actor')),
    );
  })
  .delete('/languages/:code', async (c) => {
    const { code } = parseOrThrow(codeParam, c.req.param());
    return c.json(await c.get('container').admin.catalog.deleteLanguage(code, c.get('actor')));
  })
  .put('/languages/directions', async (c) => {
    const body = parseOrThrow(directionSwitchSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.catalog.setDirection(body, c.get('actor')));
  })

  // Users
  .get('/users', async (c) => {
    const q = parseOrThrow(adminUserListQuerySchema, c.req.query());
    return c.json(await c.get('container').admin.users.list(q.q, q.cursor));
  })
  .patch('/users/:id', async (c) => {
    const { id } = parseOrThrow(userIdParam, c.req.param());
    const body = parseOrThrow(adminUserPatchSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.users.update(id, body, c.get('actor')));
  })

  // Settings
  .get('/settings', async (c) => c.json(await c.get('container').admin.ops.getSettings()))
  .put('/settings', async (c) => {
    const body = parseOrThrow(settingsUpdateSchema, await readJson(c.req));
    return c.json(await c.get('container').admin.ops.updateSettings(body, c.get('actor')));
  })

  // CSV import (PRD §8.3, FR-A60): template, dry run, commit. Same service as `pnpm db:seed`.
  .get('/import/template', async (c) => {
    // Every language, inactive ones too, so their content can be prepared (D-027).
    const languages = (await c.get('container').languages.listAll()).map((l) => l.code);
    return c.body(importTemplateCsv(languages), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="flipgloss-import-template.csv"',
    });
  })
  .post('/import', burstLimit('RL_IMPORT', adminKey), async (c) => {
    const q = parseOrThrow(importQuerySchema, c.req.query());
    const tooLarge = () => new ValidationError('The file is larger than 2 MB');
    // Refuse oversized uploads before reading them (the multipart overhead is small).
    if (Number(c.req.header('Content-Length') ?? '0') > IMPORT_MAX_FILE_BYTES + 64 * 1024) {
      throw tooLarge();
    }
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new ValidationError('Expected a multipart form with a "file" field');
    }
    const file = form.get('file');
    if (!(file instanceof File)) throw new ValidationError('Choose a CSV file to upload');
    if (file.size > IMPORT_MAX_FILE_BYTES) throw tooLarge();
    let csvText: string;
    try {
      csvText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
        await file.arrayBuffer(),
      );
    } catch {
      throw new ValidationError(
        'The file isn’t valid UTF-8. In Excel, save it as “CSV UTF-8 (Comma delimited)”.',
      );
    }
    const report = await c.get('container').csvImport.run({
      csvText,
      fileName: file.name.slice(0, 200) || 'upload.csv',
      dryRun: q.dryRun,
      createMissingTopics: q.createMissingTopics,
      actor: c.get('actor'),
    });
    return c.json(report);
  })

  // Audit log (read-only: there is no endpoint to change or delete entries)
  .get('/audit', async (c) => {
    const q = parseOrThrow(auditQuerySchema, c.req.query());
    return c.json(await c.get('container').admin.ops.audit(q));
  });
