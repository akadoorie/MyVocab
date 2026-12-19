import { describe, expect, it } from 'vitest';
import { termIdentityKey, termLettersKey } from '../term/identity';
import { LANGS } from '../test-fixtures';
import {
  guardCell,
  joinList,
  perLanguageColumn,
  perLanguageColumnOf,
  splitList,
  unguardCell,
} from './columns';
import { planImport, type ExistingTerm, type PlanContext } from './merge-planner';
import { parseImportCsv, type ParsedRow } from './parse-rows';
import { CsvSyntaxError, parseCsv, serializeCsv } from './rfc4180';
import { csvHeader, serializeTermsCsv, type ExportTerm } from './serialize-terms';

const opts = { languages: LANGS };
const MEANING_ID = '9b1d07c2-5a3e-4f61-8d2c-6e0f1a7b3c55';

const ctxWith = (over: Partial<PlanContext> = {}): PlanContext => ({
  languages: LANGS,
  existingTerms: new Map(),
  existingMeanings: new Map(),
  knownTopics: new Set(['home', 'idioms', 'expressions']),
  createMissingTopics: false,
  ...over,
});

const parse = (text: string) => parseImportCsv(text, opts);
const rowsOf = (text: string): ParsedRow[] => {
  const r = parse(text);
  expect(r.errors).toEqual([]);
  return r.rows;
};

const HEADER =
  'meaning,lang,text,topics,gloss_en,gloss_he,literal_he,literal_en,hints,other_synonyms';
const BLUE_MOON = [
  'blue-moon,en,Once in a blue moon,idioms,Very rarely,לעיתים רחוקות מאוד,פעם בירח כחול,,We only eat out once in a blue moon.,',
  'blue-moon,he,אחת ליובל,idioms,,,,Once in a jubilee,,',
];

describe('rfc4180', () => {
  it('parses quoted fields with commas, quotes and line breaks, CRLF and BOM', () => {
    const bom = String.fromCharCode(0xfeff);
    expect(parseCsv(`${bom}a,b\r\n"x, y","say ""hi"""\r\n"multi\nline",z`)).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['multi\nline', 'z'],
    ]);
    expect(parseCsv('a,,c\n1,2,')).toEqual([
      ['a', '', 'c'],
      ['1', '2', ''],
    ]);
    expect(parseCsv('')).toEqual([]);
  });

  it('reports an unclosed quote with its line', () => {
    expect(() => parseCsv('a\n"oops,b\nc')).toThrow(CsvSyntaxError);
    try {
      parseCsv('a\n"oops,b\nc');
    } catch (e) {
      expect((e as CsvSyntaxError).line).toBe(2);
    }
  });

  it('serializes with quoting only where needed, CRLF and an optional BOM', () => {
    const out = serializeCsv(
      [
        ['a', 'b,c', 'say "hi"', ' pad'],
        ['1', '', 'x\ny', 'z'],
      ],
      { bom: true },
    );
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe('a,"b,c","say ""hi"""," pad"\r\n1,,"x\ny",z\r\n');
    expect(serializeCsv([])).toBe('');
  });
});

describe('columns', () => {
  it('splits and joins list cells, and names per-language columns', () => {
    expect(splitList(' a | b ||c ')).toEqual(['a', 'b', 'c']);
    expect(joinList(['a', 'b'])).toBe('a|b');
    expect(perLanguageColumn('gloss', 'he')).toBe('gloss_he');
    expect(perLanguageColumnOf('literal_he')).toEqual({ kind: 'literal', lang: 'he' });
    expect(perLanguageColumnOf('literal_')).toBeUndefined();
    expect(perLanguageColumnOf('translation_meaning_he')).toBeUndefined();
  });

  it('guards formula-like cells and restores them exactly', () => {
    for (const value of ['=SUM(A1)', '+1', '-ish', '@home', "'tis", "'=x", 'plain', '']) {
      expect(unguardCell(guardCell(value))).toBe(value);
    }
    expect(guardCell('=1+1')).toBe("'=1+1");
    expect(guardCell('plain')).toBe('plain');
    expect(unguardCell("'tis")).toBe("'tis"); // a hand-written apostrophe is kept
  });
});

describe('parseImportCsv', () => {
  it('reads one row per term in one meaning', () => {
    const [en, he] = rowsOf([HEADER, ...BLUE_MOON].join('\n'));
    expect(en).toMatchObject({
      row: 2,
      meaning: { label: 'blue-moon' },
      lang: 'en',
      text: 'Once in a blue moon',
      topics: ['idioms'],
      glosses: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
      literal: { he: ['פעם בירח כחול'] },
      hints: ['We only eat out once in a blue moon.'],
    });
    expect(he).toMatchObject({
      lang: 'he',
      literal: { en: ['Once in a jubilee'] },
      glosses: {},
    });
  });

  it('reads UUIDs, flags, positions and the (same) marker', () => {
    const [row] = rowsOf(
      `meaning,lang,text,card,sample,awaiting,position_in_meaning,literal_he\n${MEANING_ID.toUpperCase()},en,needle,false,true,true,3,(Same)`,
    );
    expect(row).toMatchObject({
      meaning: { id: MEANING_ID },
      card: false,
      sample: true,
      awaiting: true,
      positionInMeaning: 3,
      literal: {},
      literalSameAsTranslation: ['he'],
    });
  });

  it('allows a term row without a meaning, but not with meaning-level cells', () => {
    expect(rowsOf('meaning,lang,text\n,en,fork')[0]?.meaning).toBeNull();
    expect(parse('meaning,lang,text,hints\n,en,fork,a hint').errors[0]?.column).toBe('meaning');
  });

  it('reports file errors: empty, unknown or duplicate columns, missing columns, too many rows', () => {
    expect(parse('').errors[0]?.message).toMatch(/empty/);
    expect(parse('meaning,lang,text,translation_he').errors[0]?.message).toMatch(/Unknown column/);
    // A column of a language that isn't set up: refused with content, skipped (a warning) when empty,
    // so a snapshot of a database with more languages restores into a fresh one.
    expect(parse('meaning,lang,text,literal_xx\nm,en,a,something').errors[0]?.message).toMatch(
      /Unknown language/,
    );
    const empty = parse('meaning,lang,text,literal_xx,gloss_xx\nm,en,a,,');
    expect(empty.errors).toEqual([]);
    expect(empty.warnings.map((w) => w.column)).toEqual(['literal_xx', 'gloss_xx']);
    expect(empty.rows).toHaveLength(1);
    expect(parse('meaning,lang,text,text').errors[0]?.message).toMatch(/Duplicate column/);
    expect(parse('lang,text').errors[0]?.message).toMatch(/Missing required column "meaning"/);
    expect(
      parseImportCsv('meaning,lang,text\nm,en,a\nm,en,b', { ...opts, maxRows: 1 }).errors[0]
        ?.message,
    ).toMatch(/Too many rows/);
    expect(parse('meaning,lang,text\n"oops,en,a').errors[0]?.message).toMatch(/unclosed quote/);
  });

  it('refuses a hint whose ** bold marks are not in pairs, on its row (D-143)', () => {
    const r = parse(
      ['meaning,lang,text,hints', 'm,en,fork,a **bold** hint|an **unclosed hint'].join('\n'),
    );
    expect(r.errors).toEqual([
      expect.objectContaining({ column: 'hints', message: expect.stringMatching(/pairs/) }),
    ]);
  });

  it('reports row errors with the column name', () => {
    const r = parse(
      [
        'meaning,lang,text,card,topics,position_in_meaning,literal_en,gloss_he',
        `${'x'.repeat(101)},en,a,maybe,Bad Slug,two,self,${'y'.repeat(501)}`,
      ].join('\n'),
    );
    expect(r.errors.map((e) => e.column)).toEqual([
      'card',
      'meaning',
      'position_in_meaning',
      'topics',
      'literal_en',
      'gloss_he',
      'meaning', // the gloss needs a meaning (the label was refused)
    ]);
    expect(r.rows).toEqual([]);
  });

  it('skips blank lines and reads guarded cells back', () => {
    const r = rowsOf("meaning,lang,text\n\n,en,'-ish\n");
    expect(r).toHaveLength(1);
    expect(r[0]?.text).toBe('-ish');
  });
});

describe('planImport', () => {
  it('creates terms, a meaning and the links between them', () => {
    const plan = planImport(rowsOf([HEADER, ...BLUE_MOON].join('\n')), ctxWith());
    expect(plan.errors).toEqual([]);
    expect(plan.termCreates.map((t) => [t.lang, t.text, t.isCard, t.topics])).toEqual([
      ['en', 'Once in a blue moon', true, ['idioms']],
      ['he', 'אחת ליובל', true, ['idioms']],
    ]);
    expect(plan.meaningCreates).toEqual([
      {
        ref: 'label:blue-moon',
        id: null,
        glosses: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
        rows: [2, 3],
      },
    ]);
    expect(plan.links.map((l) => [l.term, l.meaning, l.isNew])).toEqual([
      [
        { newKey: termIdentityKey('en', 'Once in a blue moon') },
        { newRef: 'label:blue-moon' },
        true,
      ],
      [{ newKey: termIdentityKey('he', 'אחת ליובל') }, { newRef: 'label:blue-moon' }, true],
    ]);
    expect(plan.totals).toMatchObject({
      newTerms: 2,
      newMeanings: 1,
      newLinks: 2,
      newGlosses: 2,
      newHints: 1,
      newLiteralEntries: 2,
    });
  });

  it('merges rows of the same term and meaning, and refuses differing glosses', () => {
    const plan = planImport(
      rowsOf(
        [
          'meaning,lang,text,gloss_en,hints',
          'm,en,swift,Fast,a',
          'm,en,Swift,Fast,b|a',
          'm,en,quick,Quick,',
        ].join('\n'),
      ),
      ctxWith(),
    );
    expect(plan.termCreates).toHaveLength(2);
    expect(plan.links[0]?.hints).toEqual(['a', 'b']);
    expect(plan.totals.skippedDuplicates).toBe(1);
    expect(plan.errors).toEqual([
      {
        row: 4,
        column: 'gloss_en',
        message: 'Differs from the gloss on row 2 for the same meaning',
      },
    ]);
  });

  it('merges into existing terms and meanings without overwriting', () => {
    const existingTerm: ExistingTerm = {
      id: 'term-1',
      lang: 'en',
      text: 'fork',
      topics: ['home'],
      inSampleSet: false,
      literal: {},
      literalSameAsTranslation: [],
      links: [{ meaningId: MEANING_ID, hints: ['old hint'], otherSynonyms: [] }],
    };
    const plan = planImport(
      rowsOf(
        [
          'meaning,lang,text,sample,topics,gloss_en,gloss_he,hints',
          `${MEANING_ID},en,fork,true,idioms,Different,כלי,old hint|new hint`,
        ].join('\n'),
      ),
      ctxWith({
        existingTerms: new Map([[termIdentityKey('en', 'fork'), existingTerm]]),
        existingMeanings: new Map([[MEANING_ID, { id: MEANING_ID, glosses: { en: 'A tool' } }]]),
      }),
    );
    expect(plan.termUpdates).toEqual([
      expect.objectContaining({
        id: 'term-1',
        topicsToAdd: ['idioms'],
        inSampleSet: true,
        changed: true,
      }),
    ]);
    expect(plan.meaningUpdates).toEqual([
      { id: MEANING_ID, glossesToSet: { he: 'כלי' }, rows: [2] },
    ]);
    expect(plan.links).toEqual([
      expect.objectContaining({
        term: { existingId: 'term-1' },
        meaning: { existingId: MEANING_ID },
        isNew: false,
        hints: ['old hint', 'new hint'],
        changed: true,
      }),
    ]);
    expect(plan.warnings.map((w) => w.column)).toEqual(['gloss_en']);
    expect(plan.totals).toMatchObject({
      mergedTerms: 1,
      sampleSetChanges: 1,
      newHints: 1,
      newLinks: 0,
    });
  });

  it('keeps a given UUID for a meaning that does not exist yet (round trip)', () => {
    const plan = planImport(rowsOf(`meaning,lang,text\n${MEANING_ID},en,fork`), ctxWith());
    expect(plan.meaningCreates[0]).toMatchObject({ ref: `id:${MEANING_ID}`, id: MEANING_ID });
  });

  it('checks topics: unknown, created on request, and topics that cannot be combined', () => {
    const rows = rowsOf('meaning,lang,text,topics\n,en,a,new-topic|idioms|expressions');
    expect(planImport(rows, ctxWith()).errors[0]?.message).toMatch(/Unknown topic "new-topic"/);
    const plan = planImport(
      rows,
      ctxWith({
        createMissingTopics: true,
        exclusions: new Map([
          ['idioms', 'expressions'],
          ['expressions', 'idioms'],
        ]),
      }),
    );
    expect(plan.newTopics).toEqual(['new-topic']);
    expect(plan.errors.map((e) => e.message)).toEqual([
      `A term can't be in both "expressions" and "idioms"`,
    ]);
  });

  it('refuses the built-in "Other": it holds the terms with no topic', () => {
    const rows = rowsOf('meaning,lang,text,topics\n,en,a,other|idioms');
    const plan = planImport(
      rows,
      ctxWith({ knownTopics: new Set(['idioms', 'other']), builtinTopics: new Set(['other']) }),
    );
    expect(plan.errors.map((e) => e.message)).toEqual([
      '"other" fills itself with the terms that have no topic: leave it out',
    ]);
  });

  it('refuses (same) next to a literal list, and lists over their limits after merging', () => {
    const hints = (from: number) => Array.from({ length: 11 }, (_, i) => `h${from + i}`).join('|');
    const plan = planImport(
      rowsOf(
        [
          'meaning,lang,text,literal_he,hints',
          `m,en,a,(same),${hints(0)}`,
          `m,en,a,x|y|z,${hints(100)}`,
          'm2,en,a,u|v|w,',
        ].join('\n'),
      ),
      ctxWith(),
    );
    expect(plan.errors.map((e) => [e.column, e.message.slice(0, 20)])).toEqual([
      ['literal_he', 'Either a literal tra'],
      ['literal_he', 'Too many entries aft'],
      ['hints', 'Too many entries aft'],
    ]);
  });

  it('limits meanings per term and warns about mixed scripts', () => {
    const rows = Array.from({ length: 11 }, (_, i) => `m${i},en,a,`).join('\n');
    expect(
      planImport(rowsOf(`meaning,lang,text,hints\n${rows}`), ctxWith()).errors[0]?.message,
    ).toMatch(/at most 10 meanings/);
    const mixed = planImport(rowsOf('meaning,lang,text,hints\nm,en,A מeedle,x'), ctxWith());
    expect(mixed.warnings).toEqual([expect.objectContaining({ row: 2, column: 'text' })]);
  });

  it('reports an existing term unchanged when the file adds nothing', () => {
    const existing: ExistingTerm = {
      id: 't',
      lang: 'en',
      text: 'a',
      topics: [],
      inSampleSet: false,
      literal: {},
      literalSameAsTranslation: [],
      links: [],
    };
    const plan = planImport(
      rowsOf('meaning,lang,text\n,en,a'),
      ctxWith({ existingTerms: new Map([[termIdentityKey('en', 'a'), existing]]) }),
    );
    expect(plan.termUpdates[0]?.changed).toBe(false);
  });
});

describe('planImport: the same letters with and without vowels (D-269)', () => {
  // Made-up letters only.
  const errorsOf = (csv: string, over: Partial<PlanContext> = {}) =>
    planImport(rowsOf(`meaning,lang,text\n${csv}`), ctxWith(over)).errors.map((e) => e.message);

  it('two terms with the same letters and different vowels are both new terms', () => {
    const plan = planImport(rowsOf('meaning,lang,text\nm1,he,קֶלֶמ\nm2,he,קַלָּמ'), ctxWith());
    expect(plan.errors).toEqual([]);
    expect(plan.termCreates.map((t) => t.text)).toEqual(['קֶלֶמ', 'קַלָּמ']);
  });

  it('a row without vowels among rows with them, in the file, is refused', () => {
    expect(errorsOf('m1,he,קֶלֶמ\nm2,he,קלמ')).toEqual([
      '"\u2068קלמ\u2069" has the same letters without vowels: add vowels to it first',
      'Same letters as "\u2068קֶלֶמ\u2069", which has vowels: write this term with vowels too',
    ]);
  });

  it('against existing terms: vowels are needed here, or on the existing term first', () => {
    const withVowels = new Map([[termLettersKey('he', 'קלמ'), [{ text: 'קֶלֶמ' }]]]);
    expect(errorsOf('m,he,קלמ', { sameLetters: withVowels })).toEqual([
      'Same letters as "\u2068קֶלֶמ\u2069", which has vowels: write this term with vowels too',
    ]);
    const without = new Map([[termLettersKey('he', 'קלמ'), [{ text: 'קלמ' }]]]);
    expect(errorsOf('m,he,קַלָּמ', { sameLetters: without })).toEqual([
      '"\u2068קלמ\u2069" has the same letters without vowels: add vowels to it first',
    ]);
    expect(errorsOf('m,he,קַלָּמ', { sameLetters: withVowels })).toEqual([]);
  });
});

describe('serializeTermsCsv and the round trip', () => {
  const terms: ExportTerm[] = [
    {
      lang: 'en',
      text: 'Once in a blue moon',
      isCard: true,
      awaitingApproval: false,
      inSampleSet: true,
      topics: ['idioms'],
      literal: { he: ['פעם בירח כחול'] },
      literalSameAsTranslation: [],
      meanings: [
        {
          meaningId: MEANING_ID,
          positionInMeaning: 1,
          glosses: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
          hints: ['We only eat out once in a blue moon.'],
          otherSynonyms: [],
        },
      ],
    },
    {
      lang: 'he',
      text: 'אחת ליובל',
      isCard: false,
      awaitingApproval: true,
      inSampleSet: false,
      topics: [],
      literal: {},
      literalSameAsTranslation: ['en'],
      meanings: [
        {
          meaningId: MEANING_ID,
          positionInMeaning: 1,
          glosses: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
          hints: [],
          otherSynonyms: ['=formula-like'],
        },
      ],
    },
    {
      lang: 'en',
      text: 'orphan',
      isCard: true,
      awaitingApproval: false,
      inSampleSet: false,
      topics: [],
      literal: {},
      literalSameAsTranslation: [],
      meanings: [],
    },
  ];

  it('writes a header with gloss and literal columns per language', () => {
    expect(csvHeader(['en', 'he'])).toEqual([
      'meaning',
      'lang',
      'text',
      'card',
      'sample',
      'awaiting',
      'topics',
      'position_in_meaning',
      'gloss_en',
      'gloss_he',
      'literal_en',
      'literal_he',
      'hints',
      'other_synonyms',
    ]);
  });

  it('writes glosses once per meaning, guards formulas, and imports back to the same content', () => {
    const csv = serializeTermsCsv(terms, ['en']);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("'=formula-like");
    const plan = planImport(rowsOf(csv), ctxWith());
    expect(plan.errors).toEqual([]);
    expect(
      plan.termCreates.map((t) => [
        t.lang,
        t.text,
        t.isCard,
        t.awaitingApproval,
        t.inSampleSet,
        t.topics,
        t.literal,
        t.literalSameAsTranslation,
      ]),
    ).toEqual([
      ['en', 'Once in a blue moon', true, false, true, ['idioms'], { he: ['פעם בירח כחול'] }, []],
      ['he', 'אחת ליובל', false, true, false, [], {}, ['en']],
      ['en', 'orphan', true, false, false, [], {}, []],
    ]);
    expect(plan.meaningCreates).toEqual([
      {
        ref: `id:${MEANING_ID}`,
        id: MEANING_ID,
        glosses: { en: 'Very rarely', he: 'לעיתים רחוקות מאוד' },
        rows: [2, 3],
      },
    ]);
    expect(plan.links.map((l) => [l.hints, l.otherSynonyms, l.positionInMeaning])).toEqual([
      [['We only eat out once in a blue moon.'], [], 1],
      [[], ['=formula-like'], 1],
    ]);
  });
});
