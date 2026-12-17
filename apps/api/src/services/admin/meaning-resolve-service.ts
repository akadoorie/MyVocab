import {
  MEANING_GROUP_MAX,
  MEANING_LIST_PAGE,
  type MeaningGroup,
  type MeaningGroupSave,
  type MeaningList,
  type MeaningListFilter,
} from '@myvocab/contracts';
import {
  finalMeaningOrder,
  lettersKey,
  commonGlossWords,
  meaningWarnings,
  termIssues,
  toLanguageMap,
  validateGlosses,
  validateTermMeaningLists,
  type TermData,
  type TermIssue,
  type TermMeaning,
} from '@myvocab/core';
import { sql, type SQL } from 'drizzle-orm';
import { auditInsert } from '../../db/batch';
import type { D1MeaningReviewRepository } from '../../repositories/d1/meaning-reviews';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import type { D1TermGraph, TermNode } from '../../repositories/d1/term-graph';
import {
  bumpTerm,
  deleteLink,
  deleteOrphanMeanings,
  insertMeaning,
  setGlosses,
  type D1TermRepository,
  type GroupMeaningRow,
} from '../../repositories/d1/terms';
import type { Actor, LanguageRepository } from '../../repositories/interfaces';
import { invalidateDerived, type DerivedDataService } from '../derived-data-service';

/**
 * The Resolve page (D-288): the meanings around a term, read together and saved together, so terms
 * and their lists can move from one meaning to another, and two meanings can become one, in one
 * step. The rules are the term editor's: the same validation, and every term's card checked whole.
 */

type Link = { termId: string; lang: string; hints: string[]; otherSynonyms: string[] };
/** A meaning as the save leaves it. `isNew`: created by this save. */
type Wanted = { meaningId: string; isNew: boolean; glosses: Record<string, string>; links: Link[] };

const staleError = () =>
  new ConflictError(
    'The meanings around this term were changed by someone else. Nothing was saved.',
    { reason: 'stale' },
  );
const isVersionRefusal = (e: unknown) =>
  /NOT NULL constraint failed: (terms|meanings)\.version/.test(String((e as Error)?.message ?? e));
const issuesError = (issues: readonly TermIssue[]) =>
  new ValidationError(
    issues[0]?.message ?? 'Invalid meanings',
    issues.map(({ path, message }) => ({ path, message })),
  );
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const json = (v: unknown) => JSON.stringify(v);

/** One language's links in their order, the languages in a fixed order (as stored). */
function ordered(links: readonly Link[]): Link[] {
  const langs = [...new Set(links.map((l) => l.lang))].sort();
  return langs.flatMap((lang) => links.filter((l) => l.lang === lang));
}

/**
 * Each term's place among the meaning's terms of its language: as stored while that language's
 * order stays the same (stored places may have gaps), else 1, 2, 3…
 */
function positionsIn(w: Wanted, before: GroupMeaningRow | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const lang of new Set(w.links.map((l) => l.lang))) {
    const now = w.links.filter((l) => l.lang === lang);
    const was = (before?.links ?? []).filter((l) => l.lang === lang);
    const kept = same(
      now.map((l) => l.termId),
      was.map((l) => l.termId),
    );
    now.forEach((l, i) => out.set(l.termId, kept ? was[i]!.positionInMeaning : i + 1));
  }
  return out;
}

export class MeaningResolveService {
  constructor(
    private readonly deps: {
      terms: D1TermRepository;
      graph: D1TermGraph;
      derived: DerivedDataService;
      languages: LanguageRepository;
      reviews: D1MeaningReviewRepository;
      now?: () => number;
      newId?: () => string;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  private newId(): string {
    return (this.deps.newId ?? (() => crypto.randomUUID()))();
  }

  /**
   * The term's meanings in its order, then those of the terms on them (in their order), each once;
   * the first MEANING_GROUP_MAX of them, and how many there are.
   */
  private async group(termId: string) {
    const start = (await this.deps.terms.heads([termId])).get(termId);
    if (!start || start.deleted) throw new NotFoundError('Term not found');
    const own = (await this.deps.terms.meaningIdsOfTerms([termId])).get(termId) ?? [];
    const first = await this.deps.terms.meaningsById(own);
    const members = [
      ...new Set(first.flatMap((m) => m.links.map((l) => l.termId)).filter((t) => t !== termId)),
    ];
    const theirs = await this.deps.terms.meaningIdsOfTerms(members);
    const all = [...own];
    for (const t of members) for (const m of theirs.get(t) ?? []) if (!all.includes(m)) all.push(m);
    const ids = all.slice(0, MEANING_GROUP_MAX);
    const meanings = await this.deps.terms.meaningsById(ids);
    return { start: { termId, ...start }, ids, meanings, total: all.length };
  }

  /**
   * The Meanings list (D-289): every meaning with its warnings, worked out over all of them on each
   * read. Warnings first: a meaning and the ones its warnings name stay together; then the most
   * recently changed.
   */
  /**
   * Every meaning, its terms in the languages' order, and its warnings (D-289), worked out over all
   * of them, common gloss words aside and with their "Reviewed" marks (D-290).
   */
  private async checkAll() {
    const [rows, languages, reviewed] = await Promise.all([
      this.deps.terms.allMeanings(),
      this.deps.languages.listAll(),
      this.deps.reviews.all(),
    ]);
    const rank = new Map(languages.map((l, i) => [l.code, i]));
    const rankOf = (lang: string) => rank.get(lang) ?? languages.length;
    for (const r of rows) r.terms.sort((a, b) => rankOf(a.lang) - rankOf(b.lang));
    const common = commonGlossWords(rows.map((r) => r.glosses));
    const all = meaningWarnings(
      rows.map((r) => ({ id: r.meaningId, glosses: r.glosses, terms: r.terms })),
      { common, reviewed },
    );
    return { rows, all };
  }

  async list(query: MeaningListFilter): Promise<MeaningList> {
    const { rows, all } = await this.checkAll();
    // Warnings that count: not marked "Reviewed".
    const warnings = new Map(
      [...all]
        .map(([id, list]) => [id, list.filter((w) => !w.reviewed)] as const)
        .filter(([, list]) => list.length > 0),
    );
    const shownOf = (id: string) =>
      (query.reviewed === 'show' ? all.get(id) : warnings.get(id)) ?? [];

    const q = query.q?.trim() ?? '';
    const key = lettersKey(q);
    const matches = (r: (typeof rows)[number]) =>
      q === '' ||
      r.meaningId.startsWith(q.toLowerCase()) ||
      (key !== '' &&
        (r.terms.some((t) => lettersKey(t.text).includes(key)) ||
          Object.values(r.glosses).some((g) => lettersKey(g).includes(key))));
    const shown = rows.filter(
      (r) =>
        matches(r) &&
        (!query.lang || r.terms.some((t) => t.lang === query.lang)) &&
        (query.warnings !== 'only' || warnings.has(r.meaningId)),
    );

    const recent = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
      b.updatedAt - a.updatedAt || (a.meaningId < b.meaningId ? -1 : 1);
    const firstText = (r: (typeof rows)[number]) => lettersKey(r.terms[0]?.text ?? '');
    /** A warned meaning's group: the first id among it and the meanings its warnings name. */
    const cluster = (id: string) =>
      [id, ...(warnings.get(id) ?? []).flatMap((w) => ('other' in w ? [w.other] : []))].sort()[0]!;
    const sort = query.sort ?? 'warnings';
    shown.sort((a, b) => {
      if (sort === 'recent') return recent(a, b);
      if (sort === 'az') return firstText(a).localeCompare(firstText(b)) || recent(a, b);
      const [wa, wb] = [warnings.has(a.meaningId), warnings.has(b.meaningId)];
      if (wa !== wb) return wa ? -1 : 1;
      if (!wa) return recent(a, b);
      const [ca, cb] = [cluster(a.meaningId), cluster(b.meaningId)];
      return ca === cb ? (a.meaningId < b.meaningId ? -1 : 1) : ca < cb ? -1 : 1;
    });

    // Where the Resolve page opens for a row: the meanings around a term are its own and those of
    // the terms on them, so a term on this meaning, or on one next to it, that brings in the
    // meanings its warnings name.
    const byId = new Map(rows.map((r) => [r.meaningId, r]));
    const meaningsOf = new Map<string, string[]>();
    for (const r of rows)
      for (const t of r.terms)
        meaningsOf.set(t.termId, [...(meaningsOf.get(t.termId) ?? []), r.meaningId]);
    const groupOf = (termId: string) => {
      const out = new Set(meaningsOf.get(termId) ?? []);
      for (const m of [...out])
        for (const t of byId.get(m)!.terms)
          for (const x of meaningsOf.get(t.termId) ?? []) out.add(x);
      return out;
    };
    const startOf = (r: (typeof rows)[number]): string | null => {
      const need = [
        r.meaningId,
        ...shownOf(r.meaningId).flatMap((w) => ('other' in w ? [w.other] : [])),
      ];
      const nextTo = r.terms.flatMap((t) =>
        (meaningsOf.get(t.termId) ?? []).flatMap((m) => byId.get(m)!.terms),
      );
      const fits = [...r.terms, ...nextTo].find((t) => {
        const g = groupOf(t.termId);
        return g.size <= MEANING_GROUP_MAX && need.every((m) => g.has(m));
      });
      return fits?.termId ?? r.terms[0]?.termId ?? null;
    };

    const from = query.cursor ?? 0;
    const next = from + MEANING_LIST_PAGE;
    return {
      meanings: shown.slice(from, next).map((r) => ({
        meaningId: r.meaningId,
        updatedAt: r.updatedAt,
        startTermId: startOf(r),
        terms: r.terms,
        glosses: r.glosses,
        warnings: shownOf(r.meaningId).map(({ fingerprint: _, ...w }) => w),
      })),
      total: shown.length,
      withWarnings: shown.filter((r) => warnings.has(r.meaningId)).length,
      nextCursor: next < shown.length ? next : null,
    };
  }

  /** Marks the warning "Reviewed" (D-290), as it is found now. Not found: it isn't one (any more). */
  async review(key: string, actor: Actor): Promise<void> {
    const { all } = await this.checkAll();
    const found = [...all.values()].flat().find((w) => w.key === key);
    if (!found) throw new NotFoundError('No such warning');
    const [, meaningId, other] = key.split(':') as [string, string, string | undefined];
    const pair = found.kind === 'similar' || found.kind === 'samePair';
    await this.deps.reviews.save(
      { key, meaningId, otherMeaningId: pair ? other! : null, fingerprint: found.fingerprint },
      { key, kind: found.kind, ...(pair ? { other } : {}) },
      actor,
      this.now(),
    );
  }

  /** Takes the mark back: the warning shows again. */
  async unreview(key: string, actor: Actor): Promise<void> {
    if (!(await this.deps.reviews.delete(key, actor, this.now())))
      throw new NotFoundError('Not marked');
  }

  async around(termId: string): Promise<MeaningGroup> {
    const { start, meanings, total } = await this.group(termId);
    const [glosses, reviewed] = await Promise.all([
      this.deps.terms.allGlosses(),
      this.deps.reviews.all(),
    ]);
    const ids = new Set(meanings.map((m) => m.meaningId));
    const checks = {
      common: Object.fromEntries(
        [...commonGlossWords(glosses)].map(([lang, words]) => [lang, [...words]]),
      ),
      reviewed: [...reviewed]
        .filter(([key]) => key.split(':').some((part) => ids.has(part)))
        .map(([key, fingerprint]) => ({ key, fingerprint })),
    };
    const termIds = [
      ...new Set([termId, ...meanings.flatMap((m) => m.links.map((l) => l.termId))]),
    ];
    const [nodes, heads] = await Promise.all([
      this.deps.graph.load(termIds),
      this.deps.terms.heads(termIds),
    ]);
    return {
      start: { termId, lang: start.lang, text: start.text },
      meanings: meanings.map((m) => ({
        meaningId: m.meaningId,
        version: m.version,
        glosses: m.glosses,
        terms: m.links.map((l) => ({
          termId: l.termId,
          hints: l.hints,
          otherSynonyms: l.otherSynonyms,
        })),
      })),
      terms: termIds.flatMap((id) => {
        const node = nodes.get(id);
        const head = heads.get(id);
        if (!node || !head) return [];
        return [
          {
            termId: id,
            lang: head.lang,
            text: head.text,
            isCard: node.isCard,
            awaitingApproval: node.awaitingApproval,
            version: head.version,
            data: node.data,
          },
        ];
      }),
      total,
      checks,
    };
  }

  /** Saves the group as `input` describes it, in one step or not at all. Returns the group again. */
  async save(termId: string, input: MeaningGroupSave, actor: Actor): Promise<MeaningGroup> {
    const all = await this.deps.languages.listAll();
    const ctx = {
      languages: toLanguageMap(all),
      activeCodes: all.filter((l) => l.isActive).map((l) => l.code),
    };
    const { ids, meanings: stored } = await this.group(termId);
    const storedById = new Map(stored.map((m) => [m.meaningId, m]));
    const groupTerms = [
      ...new Set([termId, ...stored.flatMap((m) => m.links.map((l) => l.termId))]),
    ];

    // The body must be about the group as it was read: each meaning once, at its version.
    const named = input.meanings.flatMap((m) => (m.meaningId ? [m.meaningId] : []));
    if (named.length !== ids.length || !ids.every((id) => named.includes(id))) throw staleError();
    for (const m of input.meanings) {
      if (m.meaningId && storedById.get(m.meaningId)?.version !== m.version) throw staleError();
    }
    const heads = await this.deps.terms.heads([
      ...new Set([...groupTerms, ...input.meanings.flatMap((m) => m.terms.map((t) => t.termId))]),
    ]);
    for (const id of groupTerms) {
      if (input.termVersions[id] !== heads.get(id)?.version) throw staleError();
    }

    // Each meaning as it should be, checked as the term editor checks it.
    const issues: TermIssue[] = [];
    const wanted: Wanted[] = [];
    input.meanings.forEach((m, i) => {
      const path = `meanings[${i}]`;
      const glosses = validateGlosses(m.glosses, ctx);
      issues.push(...glosses.errors.map((e) => ({ ...e, path: `${path}.${e.path}` })));
      const links: Link[] = [];
      m.terms.forEach((t, j) => {
        const at = `${path}.terms[${j}]`;
        const head = heads.get(t.termId);
        if (!head || head.deleted) {
          issues.push({ path: at, code: 'REQUIRED', message: 'This term is no longer there' });
          return;
        }
        if (links.some((l) => l.termId === t.termId)) {
          issues.push({
            path: at,
            code: 'DUPLICATE',
            message: `“${head.text}” is twice on one meaning`,
          });
          return;
        }
        const lists = validateTermMeaningLists(t);
        issues.push(...lists.errors.map((e) => ({ ...e, path: `${at}.${e.path}` })));
        links.push({ termId: t.termId, lang: head.lang, ...lists.value });
      });
      // A new meaning nobody is on is simply not made.
      if (!m.meaningId && links.length === 0) return;
      wanted.push({
        meaningId: m.meaningId ?? this.newId(),
        isNew: !m.meaningId,
        glosses: glosses.set,
        links: ordered(links),
      });
    });
    if (issues.length > 0) throw issuesError(issues);

    // Every term involved, whole: its meanings after the save, and its card rules.
    const involved = [
      ...new Set([...groupTerms, ...wanted.flatMap((w) => w.links.map((l) => l.termId))]),
    ];
    const nodes = await this.deps.graph.load(involved);
    const group = new Set(ids);
    const wantedById = new Map(wanted.map((w) => [w.meaningId, w]));
    const on = (t: string, w: Wanted) => w.links.some((l) => l.termId === t);
    const orders = new Map<string, string[]>();
    for (const t of involved) {
      const node = nodes.get(t);
      if (!node) continue;
      const storedOrder = node.data.meanings.map((m) => m.meaningId);
      const joined = wanted.filter((w) => on(t, w)).map((w) => w.meaningId);
      const order = finalMeaningOrder(storedOrder, group, joined, (m) => {
        const w = wantedById.get(m);
        return w !== undefined && on(t, w);
      });
      orders.set(t, order);
      const data = this.termAfter(node, order, wantedById, nodes);
      const { errors } = termIssues(data, ctx);
      issues.push(
        ...errors.map((e) => ({
          ...e,
          path: `terms.${t}`,
          message: `“${data.text}”: ${e.message}`,
        })),
      );
    }
    if (issues.length > 0) throw issuesError(issues);

    // What differs from what is stored.
    const now = this.now();
    const writes: SQL[] = [];
    const changedMeanings = new Set<string>();
    const touchedTerms = new Set<string>();
    const created: string[] = [];
    const emptied: string[] = [];
    for (const w of wanted) {
      const before = storedById.get(w.meaningId);
      if (w.isNew) {
        writes.push(insertMeaning(w.meaningId, now));
        created.push(w.meaningId);
      }
      const old = before?.glosses ?? {};
      const set = Object.fromEntries(Object.entries(w.glosses).filter(([c, t]) => old[c] !== t));
      const remove = Object.keys(old).filter((c) => w.glosses[c] === undefined);
      if (Object.keys(set).length + remove.length > 0) {
        writes.push(...setGlosses(w.meaningId, set, remove));
        if (!w.isNew) changedMeanings.add(w.meaningId);
      }
      if (!w.isNew && w.links.length === 0) emptied.push(w.meaningId);
    }
    for (const t of involved) {
      const order = orders.get(t);
      const node = nodes.get(t);
      if (!order || !node) continue;
      const storedOrder = node.data.meanings.map((m) => m.meaningId);
      for (const meaningId of storedOrder) {
        const w = wantedById.get(meaningId);
        if (group.has(meaningId) && !(w && on(t, w))) {
          writes.push(deleteLink(t, meaningId));
          changedMeanings.add(meaningId);
          touchedTerms.add(t);
        }
      }
      // Positions are rewritten only when the term's order changes: stored ones may have gaps.
      const orderChanged = !same(storedOrder, order);
      order.forEach((meaningId, i) => {
        const w = wantedById.get(meaningId);
        if (!w) {
          // A meaning outside the group: only its place in the term's list can change.
          if (orderChanged) {
            writes.push(sql`UPDATE term_meanings SET position_in_term = ${i + 1}
              WHERE term_id = ${t} AND meaning_id = ${meaningId}`);
          }
          return;
        }
        const before = storedById.get(meaningId)?.links.find((l) => l.termId === t);
        const link = w.links.find((l) => l.termId === t)!;
        const inTerm = orderChanged || !before ? i + 1 : before.positionInTerm;
        const inMeaning = positionsIn(w, storedById.get(meaningId)).get(t)!;
        if (
          before &&
          before.positionInTerm === inTerm &&
          before.positionInMeaning === inMeaning &&
          same(before.hints, link.hints) &&
          same(before.otherSynonyms, link.otherSynonyms)
        ) {
          return;
        }
        writes.push(sql`
          INSERT INTO term_meanings (term_id, meaning_id, position_in_term, position_in_meaning,
            hints, other_synonyms)
          VALUES (${t}, ${meaningId}, ${inTerm}, ${inMeaning}, ${json(link.hints)},
            ${json(link.otherSynonyms)})
          ON CONFLICT (term_id, meaning_id) DO UPDATE SET position_in_term = excluded.position_in_term,
            position_in_meaning = excluded.position_in_meaning, hints = excluded.hints,
            other_synonyms = excluded.other_synonyms`);
        touchedTerms.add(t);
        if (!w.isNew) changedMeanings.add(meaningId);
      });
    }
    if (writes.length === 0) return this.around(termId);

    // The first statement checks that nothing was changed since the page read it: a version set
    // to NULL fails the batch, and nothing is written.
    const meaningVersions = stored.map((m) => [m.meaningId, m.version]);
    const termVersions = groupTerms.map((t) => [t, heads.get(t)!.version]);
    const linkCount = stored.reduce((n, m) => n + m.links.length, 0);
    const unchanged = sql`
      (SELECT COUNT(*) FROM json_each(${json(termVersions)}) AS j JOIN terms AS t
        ON t.id = json_extract(j.value, '$[0]') AND t.version = json_extract(j.value, '$[1]')
        AND t.deleted_at IS NULL) = ${termVersions.length}
      AND (SELECT COUNT(*) FROM json_each(${json(meaningVersions)}) AS j JOIN meanings AS m
        ON m.id = json_extract(j.value, '$[0]') AND m.version = json_extract(j.value, '$[1]'))
        = ${meaningVersions.length}
      AND (SELECT COUNT(*) FROM term_meanings AS tm JOIN terms AS t ON t.id = tm.term_id
        AND t.deleted_at IS NULL WHERE tm.meaning_id IN (SELECT value FROM json_each(${json(ids)})))
        = ${linkCount}
      AND (SELECT COUNT(*) FROM terms WHERE deleted_at IS NULL
        AND id IN (SELECT value FROM json_each(${json(involved)}))) = ${involved.length}`;
    const meaningsGuarded = [...changedMeanings];
    const termsBumped = [...touchedTerms];
    const guard =
      meaningsGuarded.length > 0
        ? sql`UPDATE meanings SET version = CASE WHEN ${unchanged} THEN version + 1 END,
            updated_at = ${now} WHERE id IN (SELECT value FROM json_each(${json(meaningsGuarded)}))`
        : sql`UPDATE terms SET version = CASE WHEN ${unchanged} THEN version + 1 END,
            updated_at = ${now} WHERE id IN (SELECT value FROM json_each(${json(termsBumped)}))`;
    const bumps =
      meaningsGuarded.length > 0 ? termsBumped.map((t) => bumpTerm(t, now)) : ([] as SQL[]);

    const text = (t: string) => heads.get(t)?.text ?? null;
    const view = (m: { meaningId: string; glosses: Record<string, string>; links: Link[] }) => ({
      meaningId: m.meaningId,
      glosses: m.glosses,
      terms: m.links.map((l) => ({
        termId: l.termId,
        text: text(l.termId),
        hints: l.hints,
        otherSynonyms: l.otherSynonyms,
      })),
    });
    const audit = auditInsert(
      {
        actor,
        action: 'meaning.resolve',
        entityType: 'term',
        entityId: termId,
        // The group's changed meanings before and after, whole, so any of it can be brought back.
        details: {
          before: stored.filter((m) => changedMeanings.has(m.meaningId)).map(view),
          after: wanted
            .filter((w) => w.isNew || changedMeanings.has(w.meaningId))
            .filter((w) => w.links.length > 0)
            .map(view),
          ...(created.length > 0 ? { created } : {}),
          ...(emptied.length > 0 ? { deleted: emptied } : {}),
        },
      },
      now,
    );
    const affected = [...new Set([...involved])];
    try {
      await this.deps.terms.run([
        guard,
        ...bumps,
        ...writes,
        ...(emptied.length > 0 ? [deleteOrphanMeanings(emptied)] : []),
        audit,
        ...invalidateDerived(affected, now),
      ]);
    } catch (e) {
      if (isVersionRefusal(e)) throw staleError();
      throw e;
    }
    await this.deps.derived.refresh(affected);
    return this.around(termId);
  }

  /** A term's data with its meanings as the save leaves them (for its card rules). */
  private termAfter(
    node: TermNode,
    order: readonly string[],
    wanted: ReadonlyMap<string, Wanted>,
    nodes: ReadonlyMap<string, TermNode>,
  ): TermData {
    const t = node.data.id;
    const kept = new Map(node.data.meanings.map((m) => [m.meaningId, m]));
    const meanings = order.flatMap((meaningId): TermMeaning[] => {
      const w = wanted.get(meaningId);
      if (!w) {
        const m = kept.get(meaningId);
        return m ? [m] : [];
      }
      const own = w.links.find((l) => l.termId === t)!;
      return [
        {
          meaningId,
          glosses: w.glosses,
          terms: w.links
            .filter((l) => l.termId !== t)
            .map((l) => ({
              termId: l.termId,
              lang: l.lang,
              text: nodes.get(l.termId)?.data.text ?? '',
            })),
          hints: own.hints,
          otherSynonyms: own.otherSynonyms,
        },
      ];
    });
    return { ...node.data, meanings };
  }
}
