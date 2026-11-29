import { csvHeader, serializeCsv } from '@myvocab/core';

/**
 * The CSV template (FR-A60, PRD §8.3): the header for every language (D-027) and illustrative rows,
 * one per term in one meaning. "Swift" has two meanings; each meaning's Hebrew term is its
 * translation (and gets "Swift" as its translation back). UTF-8 with BOM so Excel shows Hebrew.
 */
const EXAMPLES: Record<string, string>[] = [
  {
    meaning: 'swift-fast',
    lang: 'en',
    text: 'Swift',
    card: 'true',
    explanation_en: 'Moving or able to move very fast',
    hints: 'He gave a swift reply.',
    other_synonyms: 'quick|rapid',
  },
  {
    meaning: 'swift-fast',
    lang: 'he',
    text: 'מהיר',
    card: 'true',
    hints: 'הרכבת המהירה הגיעה בזמן.',
  },
  { meaning: 'swift-fast', lang: 'en', text: 'fast', card: 'false' },
  {
    meaning: 'swift-bird',
    lang: 'en',
    text: 'Swift',
    explanation_en: 'A small bird that flies very fast',
    hints: 'A swift nested under the roof.',
  },
  { meaning: 'swift-bird', lang: 'he', text: 'סנונית', card: 'false' },
  {
    meaning: 'sample-expression',
    lang: 'en',
    text: 'sample expression',
    card: 'true',
    explanation_en: 'What the expression means',
    literal_he: 'תרגום מילולי לדוגמה',
    hints: 'A sentence that uses the sample expression.',
  },
  { meaning: 'sample-expression', lang: 'he', text: 'ביטוי מקביל לדוגמה', card: 'false' },
];

export function importTemplateCsv(languages: readonly string[]): string {
  const header = csvHeader(languages);
  const rows = EXAMPLES.filter((e) => languages.includes(e.lang ?? '')).map((e) =>
    header.map((column) => e[column] ?? ''),
  );
  return serializeCsv([header, ...rows], { bom: true });
}
