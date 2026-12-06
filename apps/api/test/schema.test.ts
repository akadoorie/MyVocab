import { applyD1Migrations, env, reset } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

/** Database-level guarantees from PRD §11 that must survive future migrations. */
const now = Date.now();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const insertTerm = (
  id: string,
  lang: string,
  text: string,
  columns: Record<string, string> = {},
) => {
  const names = Object.keys(columns);
  return env.DB.prepare(
    `INSERT INTO terms (id, lang, text, normalized_text, created_at, updated_at${names.map((n) => `, ${n}`).join('')})
     VALUES (?, ?, ?, ?, ?, ?${names.map(() => ', ?').join('')})`,
  )
    .bind(id, lang, text, text.toLowerCase(), now, now, ...Object.values(columns))
    .run();
};
const insertUser = (id: string) =>
  env.DB.prepare(
    `INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
     VALUES (?, 'U', ?, 1, ?, ?)`,
  )
    .bind(id, `${id}@example.test`, now, now)
    .run();
const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;

describe('schema', () => {
  it('keeps the link and derived tables with small rows WITHOUT ROWID (D-010)', async () => {
    const tables = [
      'meaning_glosses',
      'term_meanings',
      'term_topics',
      'user_known_terms',
      'user_saved_cards',
      'practice_pool',
      'practice_counts',
      'term_gaps',
      'term_search_words',
      'usage_counters',
      'usage_daily',
      'learner_daily',
      'known_term_ranks',
    ];
    const { results } = await env.DB.prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'table'
       AND name IN (${tables.map(() => '?').join(',')})`,
    )
      .bind(...tables)
      .all<{ name: string; sql: string }>();
    expect(results).toHaveLength(tables.length);
    for (const r of results) expect(r.sql, r.name).toMatch(/WITHOUT ROWID\s*$/i);
    // Large rows: normal tables.
    for (const name of ['terms', 'meanings', 'term_cards']) {
      const row = await env.DB.prepare(`SELECT sql FROM sqlite_master WHERE name = ?`)
        .bind(name)
        .first<{ sql: string }>();
      expect(row?.sql, name).not.toMatch(/WITHOUT ROWID/i);
    }
  });

  it('has no item tables left (D-133)', async () => {
    const { results } = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type IN ('table', 'index') AND name LIKE '%item%'`,
    ).all();
    expect(results).toEqual([]);
  });

  it('keys known terms and saved cards by user, term and target language, and cascades', async () => {
    for (const table of ['user_known_terms', 'user_saved_cards']) {
      const { results } = await env.DB.prepare(
        `SELECT name FROM pragma_table_info(?) WHERE pk > 0 ORDER BY pk`,
      )
        .bind(table)
        .all<{ name: string }>();
      expect(results.map((r) => r.name)).toEqual(['user_id', 'term_id', 'lang_target']);
    }
    await insertTerm('t-1', 'en', 'Cascade');
    await insertUser('u-1');
    const known = (target: string) =>
      env.DB.prepare(
        `INSERT INTO user_known_terms (user_id, term_id, lang_target, known_in_round, known_at)
         VALUES ('u-1', 't-1', ?, 1, ?)`,
      )
        .bind(target, now)
        .run();
    await known('he');
    await known('en');
    await expect(known('he')).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
    await env.DB.prepare(
      `INSERT INTO user_saved_cards (user_id, term_id, lang_target, saved_at) VALUES ('u-1', 't-1', 'he', ?)`,
    )
      .bind(now)
      .run();
    await env.DB.prepare(`DELETE FROM terms WHERE id = 't-1'`).run();
    expect(await count('user_known_terms')).toBe(0);
    expect(await count('user_saved_cards')).toBe(0);
  });

  it('cascades a purged term to its links and derived rows, and a meaning to its glosses', async () => {
    await insertTerm('t-1', 'en', 'Once in a blue moon');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO meanings (id, created_at, updated_at) VALUES ('m-1', ?, ?)`).bind(
        now,
        now,
      ),
      env.DB.prepare(
        `INSERT INTO meaning_glosses (meaning_id, lang, text) VALUES ('m-1', 'en', 'Very rarely')`,
      ),
      env.DB.prepare(
        `INSERT INTO term_meanings (term_id, meaning_id, position_in_term, position_in_meaning) VALUES ('t-1', 'm-1', 1, 1)`,
      ),
      env.DB.prepare(
        `INSERT INTO term_cards (term_id, lang_target, card) VALUES ('t-1', 'en', '{}')`,
      ),
      env.DB.prepare(
        `INSERT INTO practice_pool (lang_source, lang_target, topic_id, sample, rand_key, term_id) VALUES ('en', 'en', 0, 0, 42, 't-1')`,
      ),
      env.DB.prepare(`INSERT INTO term_gaps (kind, lang, term_id) VALUES ('no_hints', '', 't-1')`),
      env.DB.prepare(
        `INSERT INTO term_search_words (lang, word, term_id) VALUES ('en', 'blue', 't-1')`,
      ),
    ]);
    await env.DB.prepare(`DELETE FROM terms WHERE id = 't-1'`).run();
    for (const table of [
      'term_meanings',
      'term_cards',
      'practice_pool',
      'term_gaps',
      'term_search_words',
    ]) {
      expect(await count(table), table).toBe(0);
    }
    expect(await count('meanings')).toBe(1); // removed by the service with its last term
    await env.DB.prepare(`DELETE FROM meanings WHERE id = 'm-1'`).run();
    expect(await count('meaning_glosses')).toBe(0);
  });

  it('seeds English and Hebrew', async () => {
    const { results } = await env.DB.prepare(
      'SELECT code, dir, script FROM languages ORDER BY sort_order',
    ).all();
    expect(results).toEqual([
      { code: 'en', dir: 'ltr', script: 'Latn' },
      { code: 'he', dir: 'rtl', script: 'Hebr' },
    ]);
  });

  it('rejects a literal translation into the term own language and bad JSON shapes (CHECK)', async () => {
    await expect(insertTerm('a', 'en', 'A', { literal: '{"en":["x"]}' })).rejects.toThrow(/CHECK/);
    await expect(insertTerm('b', 'en', 'B', { literal: '["x"]' })).rejects.toThrow(/CHECK/);
    await expect(insertTerm('c', 'en', 'C', { literal_same_as_translation: '{}' })).rejects.toThrow(
      /CHECK/,
    );
    await expect(insertTerm('d', 'en', 'D', { literal: '{"he":["פשוט"]}' })).resolves.toBeTruthy();
    const row = await env.DB.prepare(
      `SELECT is_card, awaiting_approval, in_sample_set, literal_same_as_translation, meaning_count FROM terms WHERE id = 'd'`,
    ).first();
    expect(row).toEqual({
      is_card: 1,
      awaiting_approval: 0,
      in_sample_set: 0,
      literal_same_as_translation: '[]',
      meaning_count: 0,
    });
    await env.DB.prepare(`INSERT INTO meanings (id, created_at, updated_at) VALUES ('m', ?, ?)`)
      .bind(now, now)
      .run();
    await expect(
      env.DB.prepare(
        `INSERT INTO term_meanings (term_id, meaning_id, position_in_term, position_in_meaning, hints) VALUES ('d', 'm', 1, 1, '{}')`,
      ).run(),
    ).rejects.toThrow(/CHECK/);
    await expect(
      env.DB.prepare(
        `INSERT INTO term_gaps (kind, lang, term_id) VALUES ('other', 'en', 'd')`,
      ).run(),
    ).rejects.toThrow(/CHECK/);
  });

  it('enforces one term per language + normalized text outside Trash', async () => {
    await insertTerm('t-1', 'he', 'מהיר');
    await expect(insertTerm('t-2', 'he', 'מהיר')).rejects.toThrow(/UNIQUE/);
    await env.DB.prepare(`UPDATE terms SET deleted_at = ? WHERE id = 't-1'`).bind(now).run();
    await expect(insertTerm('t-2', 'he', 'מהיר')).resolves.toBeTruthy();
  });

  it('enforces foreign keys', async () => {
    await expect(insertTerm('t-1', 'fr', 'Bonjour')).rejects.toThrow(/FOREIGN KEY/);
    await expect(
      env.DB.prepare(
        `INSERT INTO meaning_glosses (meaning_id, lang, text) VALUES ('missing', 'en', 'x')`,
      ).run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it('adds a saved-cards limit to users, empty by default', async () => {
    await insertUser('u-1');
    expect(await env.DB.prepare(`SELECT saved_cards_limit FROM "user"`).first()).toEqual({
      saved_cards_limit: null,
    });
  });
});

describe('migration 0010 (items → terms)', () => {
  it('keeps every item, topic link and known mark, and renames the audit history', async () => {
    // Back to the database as it was before 0010, with content, links, marks and audit entries.
    await reset();
    await applyD1Migrations(
      env.DB,
      env.TEST_MIGRATIONS.filter((m) => m.name < '0010'),
    );
    const item = (text: string, lang: string, columns: string, values: unknown[]) =>
      env.DB.prepare(
        `INSERT INTO items (lang, text, normalized_text, created_at, updated_at, version${columns})
         VALUES (?, ?, ?, ?, ?, 3${values.map(() => ', ?').join('')})`,
      )
        .bind(lang, text, text.toLowerCase(), now, now, ...values)
        .run();
    await item('Needle', 'en', ', translation_literal, in_sample_set', [
      '{"he":["=parallel"],"ar":["إبرة"]}',
      1,
    ]);
    await item('Draft', 'en', ', status', ['draft']);
    await item('Gone', 'en', ', deleted_at', [now]);
    await insertUser('u-keep');
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO topics (slug, name, created_at, updated_at) VALUES ('home', 'Home', ?, ?)`,
      ).bind(now, now),
      env.DB.prepare(
        `INSERT INTO item_topics (item_id, topic_id) SELECT i.id, t.id FROM items i, topics t WHERE i.text IN ('Needle', 'Draft') AND t.slug = 'home'`,
      ),
      env.DB.prepare(
        `INSERT INTO user_known_items (user_id, item_id, known_target, known_in_round, known_at)
         SELECT 'u-keep', id, 'he', 2, 111 FROM items WHERE text = 'Needle'`,
      ),
      env.DB.prepare(
        `INSERT INTO user_known_items (user_id, item_id, known_target, known_in_round, known_at)
         SELECT 'u-keep', id, 'en', 1, 222 FROM items WHERE text = 'Needle'`,
      ),
      env.DB.prepare(
        `INSERT INTO audit_log (action, entity_type, entity_id, details, created_at)
         SELECT 'item.update', 'item', CAST(id AS TEXT), '{"itemId":1}', ? FROM items WHERE text = 'Needle'`,
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO audit_log (action, entity_type, entity_id, created_at) VALUES ('item.purge', 'item', '999', ?)`,
      ).bind(now),
      env.DB.prepare(
        `INSERT INTO audit_log (action, entity_type, entity_id, created_at) VALUES ('csv.import', 'import', NULL, ?)`,
      ).bind(now),
    ]);

    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    const terms = await env.DB.prepare(
      `SELECT id, text, is_card, in_sample_set, literal, literal_same_as_translation, version, deleted_at IS NOT NULL AS trashed
       FROM terms ORDER BY text`,
    ).all<Record<string, unknown>>();
    expect(terms.results.map(({ id: _id, ...rest }) => rest)).toEqual([
      {
        text: 'Draft',
        is_card: 0,
        in_sample_set: 0,
        literal: '{}',
        literal_same_as_translation: '[]',
        version: 3,
        trashed: 0,
      },
      {
        text: 'Gone',
        is_card: 1,
        in_sample_set: 0,
        literal: '{}',
        literal_same_as_translation: '[]',
        version: 3,
        trashed: 1,
      },
      {
        text: 'Needle',
        is_card: 1,
        in_sample_set: 1,
        literal: '{"ar":["إبرة"]}',
        literal_same_as_translation: '["he"]',
        version: 3,
        trashed: 0,
      },
    ]);
    const ids = terms.results.map((t) => t.id as string);
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(3);
    const needle = terms.results.find((t) => t.text === 'Needle')?.id;

    expect(await count('term_topics')).toBe(2);
    const marks = await env.DB.prepare(
      `SELECT user_id, term_id, lang_target, known_in_round, known_at FROM user_known_terms ORDER BY lang_target`,
    ).all();
    expect(marks.results).toEqual([
      { user_id: 'u-keep', term_id: needle, lang_target: 'en', known_in_round: 1, known_at: 222 },
      { user_id: 'u-keep', term_id: needle, lang_target: 'he', known_in_round: 2, known_at: 111 },
    ]);

    const audit = await env.DB.prepare(
      `SELECT action, entity_type, entity_id, details FROM audit_log ORDER BY id`,
    ).all();
    expect(audit.results).toEqual([
      { action: 'term.update', entity_type: 'term', entity_id: needle, details: '{"itemId":1}' },
      { action: 'term.purge', entity_type: 'term', entity_id: '999', details: null },
      { action: 'csv.import', entity_type: 'import', entity_id: null, details: null },
    ]);

    const left = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE name IN ('items', 'item_topics', 'user_known_items', '__term_ids')`,
    ).all();
    expect(left.results).toEqual([]);
  });
});
