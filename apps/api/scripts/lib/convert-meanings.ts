import { normalize, parseCsv, type ExportTerm } from '@myvocab/core';

/**
 * The one-off conversion of the old vocabulary (one item per word, translations as lists) to terms
 * and meanings (plan, phase 7; D-133). Pure: old CSV text in, new terms and a review report out.
 * Deleted after the production conversion.
 *
 * Rules (agreed):
 * - One meaning per explanation entry; each becomes that meaning's explanation in the item's own
 *   language. An item without one gets a single meaning with no explanation.
 * - Per other language, the parallel entries (or else the meaning entries) become terms in that
 *   language. Where both exist, the meaning entries become that language's explanation.
 * - A trailing "(…)" on a translation is stripped (and flagged).
 * - Alignment: one meaning → everything attaches to it; N meanings and N translations → by order
 *   (flagged); otherwise → meaning 1 (flagged).
 * - A translation naming another item joins that item: items that list each other share one
 *   meaning. A one-way listing joins the other item's only meaning (flagged); a meaning is never
 *   merged with another meaning of the same term (kept apart, flagged). Other translations become
 *   new terms with Card: No.
 * - Hints and synonyms (→ other synonyms) go on the term's first meaning; for terms with several
 *   meanings they are listed in the review so each can be moved to the right meaning.
 * - "=parallel" becomes "same as the translation", which needs exactly one translation in the end.
 */

export type OldItem = {
  /** 1-based row in its file (with the file name, for the review). */
  source: string;
  lang: string;
  text: string;
  multipleMeanings: boolean;
  topics: string[];
  parallel: Record<string, string[]>;
  meaning: Record<string, string[]>;
  literal: Record<string, string[]>;
  explanation: string[];
  synonyms: string[];
  hints: string[];
  isCard: boolean;
  inSampleSet: boolean;
};

const LITERAL_SAME_AS_PARALLEL = '=parallel';
const split = (cell: string | undefined) =>
  (cell ?? '')
    .split('|')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);

/** Reads an old-format vocabulary CSV (the export of the version before terms and meanings). */
export function parseOldCsv(text: string, fileName: string): OldItem[] {
  const table = parseCsv(text.replace(/^\uFEFF/, ''));
  const [header, ...rows] = table;
  if (!header) return [];
  const names = header.map((h) => h.trim().toLowerCase());
  const col = (name: string) => names.indexOf(name);
  for (const required of ['lang', 'text']) {
    if (col(required) < 0) throw new Error(`${fileName}: missing column "${required}"`);
  }
  // A file in the new format (or a mix) would be read as old items without a word: refuse it.
  const newColumns = names.filter(
    (n) => n === 'meaning' || n === 'position_in_meaning' || n.startsWith('explanation_'),
  );
  if (newColumns.length > 0) {
    throw new Error(
      `${fileName} is already in the terms-and-meanings format (column "${newColumns[0]}"); the converter reads only the old format`,
    );
  }
  const lists = (kind: 'parallel' | 'meaning' | 'literal', row: string[]) => {
    const out: Record<string, string[]> = {};
    names.forEach((name, i) => {
      // translation_<kind>_<code>, plus the names from before D-024: translation_<code> (the
      // meaning) and literal_<code>.
      let lang: string | undefined;
      if (name.startsWith(`translation_${kind}_`)) lang = name.slice(`translation_${kind}_`.length);
      else if (kind === 'meaning' && /^translation_[a-z]{2,3}(-[a-z0-9]+)?$/.test(name))
        lang = name.slice('translation_'.length);
      else if (kind === 'literal' && name.startsWith('literal_'))
        lang = name.slice('literal_'.length);
      if (!lang) return;
      const entries = split(row[i]);
      if (entries.length > 0) out[lang] = [...(out[lang] ?? []), ...entries];
    });
    return out;
  };
  const cell = (row: string[], ...candidates: string[]) => {
    for (const c of candidates) {
      const i = col(c);
      if (i >= 0) return row[i] ?? '';
    }
    return '';
  };
  return rows
    .map((row, i) => ({ row, line: i + 2 }))
    .filter(({ row }) => row.some((c) => c.trim().length > 0))
    .map(({ row, line }) => ({
      source: `${fileName}:${line}`,
      lang: cell(row, 'lang').trim().toLowerCase(),
      text: cell(row, 'text').trim(),
      multipleMeanings: cell(row, 'multiple_meanings').trim().toLowerCase() === 'true',
      topics: split(cell(row, 'topics', 'categories')),
      parallel: lists('parallel', row),
      meaning: lists('meaning', row),
      literal: lists('literal', row),
      explanation: split(cell(row, 'explanation')),
      synonyms: split(cell(row, 'synonyms')),
      hints: split(cell(row, 'hints')),
      // Old status: published = shown in practices (Card: Yes); an empty cell was published.
      isCard: cell(row, 'status').trim().toLowerCase() !== 'draft',
      inSampleSet: cell(row, 'sample').trim().toLowerCase() === 'true',
    }));
}

export type FlagKind =
  | 'aligned_by_order'
  | 'attached_to_first'
  | 'joined_one_way'
  | 'kept_apart'
  | 'explanation_conflict'
  | 'paren_stripped'
  | 'multiple_meanings_mismatch'
  | 'lists_to_place'
  | 'same_as_translation_invalid'
  | 'duplicate_item';

export type Flag = {
  kind: FlagKind;
  /** The term the flag is about: "en · text". */
  term: string;
  source: string;
  detail: string;
};

export type ConversionReport = {
  items: number;
  meanings: number;
  /** Meanings that hold more than one item's meaning (items that list each other). */
  merged: number;
  newTerms: number;
  links: number;
  flags: Flag[];
  /** Flags that would make the import refuse the file. */
  blocking: number;
};

type Node = {
  item: number;
  index: number;
  /** The item's own explanation of this meaning. */
  explanation: string | null;
  /** Translations attached to this meaning, per language, in order. */
  translations: Record<string, string[]>;
  /** Explanations in other languages (the meaning entries when a parallel exists). */
  otherExplanations: Record<string, string>;
};

const key = (lang: string, text: string) => `${lang}\u0001${normalize(text)}`;
const label = (lang: string, text: string) => `${lang} · ${text}`;
const PAREN = /\s*\([^()]*\)\s*$/;

export function convert(
  items: OldItem[],
  newId: () => string = () => crypto.randomUUID(),
): { terms: ExportTerm[]; report: ConversionReport } {
  const flags: Flag[] = [];
  const flag = (kind: FlagKind, item: OldItem, detail: string) =>
    flags.push({ kind, term: label(item.lang, item.text), source: item.source, detail });

  // ── items, one per identity (a later duplicate row is reported and skipped) ──
  const byKey = new Map<string, number>();
  const list: OldItem[] = [];
  for (const item of items) {
    const k = key(item.lang, item.text);
    if (byKey.has(k)) {
      flag(
        'duplicate_item',
        item,
        `Also on ${list[byKey.get(k) as number]?.source}; this row is skipped`,
      );
      continue;
    }
    byKey.set(k, list.length);
    list.push(item);
  }

  // ── each item's meanings, with its translations aligned to them ──
  const nodes: Node[] = [];
  const nodesOf: number[][] = [];
  list.forEach((item, itemIndex) => {
    const count = Math.max(1, item.explanation.length);
    if (item.multipleMeanings !== count > 1) {
      flag(
        'multiple_meanings_mismatch',
        item,
        `"Multiple meanings" was ${item.multipleMeanings ? 'on' : 'off'} with ${item.explanation.length} explanation entries; the meanings follow the explanations`,
      );
    }
    const mine: number[] = [];
    for (let i = 0; i < count; i++) {
      mine.push(nodes.length);
      nodes.push({
        item: itemIndex,
        index: i,
        explanation: item.explanation[i] ?? null,
        translations: {},
        otherExplanations: {},
      });
    }
    nodesOf.push(mine);
    const langs = new Set([...Object.keys(item.parallel), ...Object.keys(item.meaning)]);
    for (const lang of langs) {
      if (lang === item.lang) continue;
      const parallel = item.parallel[lang] ?? [];
      const meaningEntries = item.meaning[lang] ?? [];
      const raw = parallel.length > 0 ? parallel : meaningEntries;
      const explanations = parallel.length > 0 ? meaningEntries : [];
      const translations = raw.map((t) => {
        const stripped = t.replace(PAREN, '').trim();
        if (stripped !== t && stripped.length > 0) {
          flag('paren_stripped', item, `${lang}: "${t}" → "${stripped}"`);
          return stripped;
        }
        return t;
      });
      const at = (i: number) => nodes[mine[i] as number] as Node;
      if (count === 1) {
        at(0).translations[lang] = translations;
      } else if (translations.length === count) {
        translations.forEach((t, i) => (at(i).translations[lang] = [t]));
        flag(
          'aligned_by_order',
          item,
          `${lang}: ${count} meanings and ${count} translations, matched in order`,
        );
      } else if (translations.length > 0) {
        at(0).translations[lang] = translations;
        flag(
          'attached_to_first',
          item,
          `${lang}: ${count} meanings but ${translations.length} translations; all attached to meaning 1`,
        );
      }
      if (explanations.length > 0) {
        if (count > 1 && explanations.length === count) {
          explanations.forEach((e, i) => (at(i).otherExplanations[lang] = e));
        } else {
          at(0).otherExplanations[lang] = explanations.join('; ');
        }
      }
    }
  });

  // ── items that list each other share one meaning (union-find over the nodes) ──
  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const members = (root: number) => nodes.map((_, i) => i).filter((i) => find(i) === root);
  /** Joins two meanings unless that would put two meanings of one term together. */
  const union = (a: number, b: number): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    const seen = new Map<number, number>();
    for (const i of [...members(ra), ...members(rb)]) {
      const n = nodes[i] as Node;
      const earlier = seen.get(n.item);
      if (earlier !== undefined && earlier !== n.index) return false;
      seen.set(n.item, n.index);
    }
    parent[Math.max(ra, rb)] = Math.min(ra, rb);
    return true;
  };
  nodes.forEach((node, nodeIndex) => {
    const owner = list[node.item] as OldItem;
    for (const [lang, texts] of Object.entries(node.translations)) {
      for (const text of texts) {
        const otherIndex = byKey.get(key(lang, text));
        if (otherIndex === undefined) continue;
        const other = list[otherIndex] as OldItem;
        const otherNodes = nodesOf[otherIndex] as number[];
        // The other item's meaning that lists this item back.
        const back = otherNodes.find((i) =>
          ((nodes[i] as Node).translations[owner.lang] ?? []).some(
            (t) => normalize(t) === normalize(owner.text),
          ),
        );
        let target = back;
        if (target === undefined && otherNodes.length === 1) {
          target = otherNodes[0];
          flag(
            'joined_one_way',
            owner,
            `Joins the only meaning of "${label(other.lang, other.text)}", which doesn't list it back`,
          );
        }
        if (target !== undefined && union(nodeIndex, target)) continue;
        // Linked to this meaning as a term of its own (below), not shared.
        flag(
          'kept_apart',
          owner,
          target === undefined
            ? `"${label(other.lang, other.text)}" has ${otherNodes.length} meanings and none lists it back; it is added to meaning ${node.index + 1} as an extra meaning of its own`
            : `Sharing a meaning with "${label(other.lang, other.text)}" would merge two meanings of one term; "${label(other.lang, other.text)}" is added to meaning ${node.index + 1} instead`,
        );
      }
    }
  });

  // ── the meanings: explanations and terms per language, in order ──
  type Meaning = {
    id: string;
    explanations: Record<string, string>;
    /** Term keys per language, in order. */
    terms: Map<string, string[]>;
  };
  type Term = {
    key: string;
    lang: string;
    text: string;
    item: OldItem | null;
    /** Meaning ids in the term's order, with the lists of the term in that meaning. */
    meanings: { id: string; hints: string[]; otherSynonyms: string[] }[];
  };
  const meanings = new Map<number, Meaning>(); // root → meaning
  const terms = new Map<string, Term>();
  const termOf = (lang: string, text: string, item: OldItem | null): Term => {
    const k = key(lang, text);
    let t = terms.get(k);
    if (!t) {
      t = { key: k, lang, text, item, meanings: [] };
      terms.set(k, t);
    }
    return t;
  };
  const link = (term: Term, meaning: Meaning) => {
    if (!term.meanings.some((m) => m.id === meaning.id)) {
      term.meanings.push({ id: meaning.id, hints: [], otherSynonyms: [] });
    }
    const inLang = meaning.terms.get(term.lang) ?? [];
    if (!inLang.includes(term.key)) inLang.push(term.key);
    meaning.terms.set(term.lang, inLang);
  };

  // Item terms first (file order), so each item's own meanings come in its own order.
  list.forEach((item) => termOf(item.lang, item.text, item));
  const roots = [...new Set(nodes.map((_, i) => find(i)))].sort((a, b) => a - b);
  for (const root of roots) {
    const group = members(root);
    const meaning: Meaning = { id: newId(), explanations: {}, terms: new Map() };
    meanings.set(root, meaning);
    const setExplanation = (lang: string, text: string, item: OldItem) => {
      const earlier = meaning.explanations[lang];
      if (earlier === undefined) meaning.explanations[lang] = text;
      else if (normalize(earlier) !== normalize(text)) {
        flag(
          'explanation_conflict',
          item,
          `Its ${lang} explanation "${text}" differs from "${earlier}" on the meaning it shares; the first is kept`,
        );
      }
    };
    // Owners (the items whose meanings these are), then their translations, in listing order.
    for (const i of group) {
      const node = nodes[i] as Node;
      const owner = list[node.item] as OldItem;
      if (node.explanation) setExplanation(owner.lang, node.explanation, owner);
      for (const [lang, text] of Object.entries(node.otherExplanations))
        setExplanation(lang, text, owner);
    }
    for (const i of group) {
      const owner = list[(nodes[i] as Node).item] as OldItem;
      link(termOf(owner.lang, owner.text, owner), meaning);
    }
    for (const i of group) {
      const node = nodes[i] as Node;
      for (const [lang, texts] of Object.entries(node.translations)) {
        for (const text of texts) {
          const otherIndex = byKey.get(key(lang, text));
          if (otherIndex === undefined) {
            link(termOf(lang, text, null), meaning); // a new term, Card: No
            continue;
          }
          // An item sharing this meaning is linked as an owner already; one kept apart is linked
          // here, as an extra meaning of its own.
          if ((nodesOf[otherIndex] as number[]).some((n) => find(n) === root)) continue;
          link(termOf(lang, text, list[otherIndex] as OldItem), meaning);
        }
      }
    }
  }

  // An item's own meanings come first, in its own order (a shared one may have been built earlier);
  // meanings it was added to as an extra come after them.
  list.forEach((item, itemIndex) => {
    const term = terms.get(key(item.lang, item.text)) as Term;
    const own = (nodesOf[itemIndex] as number[]).map((n) => (meanings.get(find(n)) as Meaning).id);
    const rank = (id: string) => {
      const i = own.indexOf(id);
      return i < 0 ? own.length : i;
    };
    term.meanings.sort((a, b) => rank(a.id) - rank(b.id));
  });

  // ── hints and synonyms: on the item's first meaning; listed for review when there are more ──
  list.forEach((item, itemIndex) => {
    const term = terms.get(key(item.lang, item.text)) as Term;
    const first = meanings.get(find((nodesOf[itemIndex] as number[])[0] as number)) as Meaning;
    const entry = term.meanings.find((m) => m.id === first.id);
    if (!entry) return;
    // Synonyms that are already terms on this meaning (exact synonyms) are not repeated.
    const sameLanguage = new Set(
      (first.terms.get(item.lang) ?? []).map((k) => normalize(terms.get(k)?.text ?? '')),
    );
    entry.hints = [...item.hints];
    entry.otherSynonyms = item.synonyms.filter((s) => !sameLanguage.has(normalize(s)));
    if (term.meanings.length > 1 && (item.hints.length > 0 || item.synonyms.length > 0)) {
      flag(
        'lists_to_place',
        item,
        `${term.meanings.length} meanings: its ${item.hints.length} hints and ${item.synonyms.length} synonyms are on meaning 1; move any that belong to another meaning`,
      );
    }
  });

  // ── "same as the translation" needs exactly one translation in that language ──
  const exportTerms: ExportTerm[] = [];
  for (const term of terms.values()) {
    const item = term.item;
    const literal: Record<string, string[]> = {};
    const sameAs: string[] = [];
    if (item) {
      for (const [lang, entries] of Object.entries(item.literal)) {
        if (entries.length === 1 && entries[0] === LITERAL_SAME_AS_PARALLEL) {
          const translations = new Set(
            term.meanings.flatMap((m) =>
              [...(meaningById(m.id)?.terms.get(lang) ?? [])].filter((k) => k !== term.key),
            ),
          );
          if (translations.size === 1) sameAs.push(lang);
          else {
            flag(
              'same_as_translation_invalid',
              item,
              `${lang}: "same as the translation" needs exactly one translation, and it has ${translations.size}. The import will refuse the file until this is fixed`,
            );
            sameAs.push(lang);
          }
        } else if (entries.length > 0) {
          literal[lang] = entries;
        }
      }
    }
    exportTerms.push({
      lang: term.lang,
      text: term.text,
      isCard: item ? item.isCard : false,
      inSampleSet: item ? item.inSampleSet : false,
      topics: item ? item.topics : [],
      literal,
      literalSameAsTranslation: sameAs,
      meanings: term.meanings.map((m) => {
        const meaning = meaningById(m.id) as Meaning;
        return {
          meaningId: m.id,
          positionInMeaning: (meaning.terms.get(term.lang) ?? []).indexOf(term.key) + 1,
          explanations: meaning.explanations,
          hints: m.hints,
          otherSynonyms: m.otherSynonyms,
        };
      }),
    });
  }
  function meaningById(id: string): Meaning | undefined {
    for (const m of meanings.values()) if (m.id === id) return m;
    return undefined;
  }

  const blocking = flags.filter((f) => f.kind === 'same_as_translation_invalid').length;
  return {
    terms: exportTerms,
    report: {
      items: list.length,
      meanings: meanings.size,
      merged: [...meanings.keys()].filter((root) => members(root).length > 1).length,
      newTerms: [...terms.values()].filter((t) => !t.item).length,
      links: exportTerms.reduce((n, t) => n + t.meanings.length, 0),
      flags,
      blocking,
    },
  };
}

const FLAG_TITLES: Record<FlagKind, string> = {
  same_as_translation_invalid:
    'Blocking: "same as the translation" without exactly one translation',
  duplicate_item: 'Duplicate rows (skipped)',
  attached_to_first: 'Translations attached to meaning 1 (counts differ)',
  aligned_by_order: 'Translations matched to meanings in order',
  kept_apart: 'Meanings kept apart (an extra link instead)',
  joined_one_way: 'Joined a meaning that does not list it back',
  explanation_conflict: 'Different explanations on a shared meaning (the first is kept)',
  lists_to_place: 'Hints and synonyms to place (terms with several meanings)',
  multiple_meanings_mismatch: '"Multiple meanings" flag that did not match',
  paren_stripped: 'Trailing "(…)" removed from a translation',
};

/** The review file for the owner (Markdown, in the content repository). */
export function renderReport(
  report: ConversionReport,
  terms: ExportTerm[],
  meta: { inputs: string[]; date: string },
): string {
  const lines = [
    `# Conversion to terms and meanings — review (${meta.date})`,
    '',
    `Inputs: ${meta.inputs.join(', ')}`,
    '',
    '| What | Count |',
    '|---|---|',
    `| Items read | ${report.items} |`,
    `| Meanings | ${report.meanings} |`,
    `| Meanings shared by several items | ${report.merged} |`,
    `| New terms (Card: No) | ${report.newTerms} |`,
    `| Term–meaning links | ${report.links} |`,
    `| Flags | ${report.flags.length} |`,
    `| Blocking | ${report.blocking} |`,
    '',
    'Each flag names the term and the old row it came from. Where it helps, the meanings of the term',
    'follow: their explanations, the other terms on each meaning (per language) and, for hints to place,',
    'the hints and other synonyms now on each meaning. Fix either in the converted file next to this one',
    '(a row is one term in one meaning: change its `meaning` cell to another meaning id to move it) or in',
    'the term editor after the import.',
    '',
  ];
  const byText = new Map(terms.map((t) => [`${t.lang} · ${t.text}`, t]));
  /** The terms on each meaning, in their order. */
  const onMeaning = new Map<string, { term: ExportTerm; position: number }[]>();
  for (const t of terms) {
    for (const m of t.meanings) {
      const list = onMeaning.get(m.meaningId) ?? [];
      list.push({ term: t, position: m.positionInMeaning });
      onMeaning.set(m.meaningId, list);
    }
  }
  const detailed: FlagKind[] = [
    'aligned_by_order',
    'attached_to_first',
    'lists_to_place',
    'kept_apart',
  ];
  for (const kind of Object.keys(FLAG_TITLES) as FlagKind[]) {
    const of = report.flags.filter((f) => f.kind === kind);
    if (of.length === 0) continue;
    lines.push(`## ${FLAG_TITLES[kind]} (${of.length})`, '');
    for (const f of of) {
      lines.push(`- **${f.term}** (${f.source}): ${f.detail}`);
      const term = byText.get(f.term);
      if (!term || !detailed.includes(kind)) continue;
      term.meanings.forEach((m, i) => {
        const explanations = Object.entries(m.explanations)
          .map(([lang, e]) => `${lang}: ${e}`)
          .join(' / ');
        lines.push(
          `  - Meaning ${i + 1} (id ${m.meaningId.slice(0, 8)}): ${explanations || '(no explanation)'}`,
        );
        const others = (onMeaning.get(m.meaningId) ?? [])
          .filter((x) => x.term !== term)
          .sort((a, b) => a.term.lang.localeCompare(b.term.lang) || a.position - b.position);
        const byLang = new Map<string, string[]>();
        for (const { term: o } of others)
          byLang.set(o.lang, [...(byLang.get(o.lang) ?? []), o.text]);
        const listed = [...byLang]
          .map(([lang, texts]) => `${lang}: ${texts.join(', ')}`)
          .join(' · ');
        lines.push(`    - Other terms: ${listed || '(none)'}`);
        if (kind === 'lists_to_place' && (m.hints.length > 0 || m.otherSynonyms.length > 0)) {
          if (m.hints.length > 0) lines.push(`    - Hints: ${m.hints.join(' | ')}`);
          if (m.otherSynonyms.length > 0)
            lines.push(`    - Other synonyms: ${m.otherSynonyms.join(', ')}`);
        }
      });
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
