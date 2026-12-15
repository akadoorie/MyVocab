import type { CardLabelKey, CardLabelsDraft } from '@myvocab/core';
import { asc } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { languages } from '../../db/schema';
import type { LanguageRepository, LanguageRow } from '../interfaces';

/** Each card label's column (D-229). */
export const LABEL_COLUMNS = {
  translation: 'labelTranslation',
  translationAlsoLiteral: 'labelTranslationAlsoLiteral',
  gloss: 'labelGloss',
  literal: 'labelLiteral',
  synonyms: 'labelSynonyms',
  noSynonyms: 'labelNoSynonyms',
  noHints: 'labelNoHints',
} as const satisfies Record<CardLabelKey, keyof typeof languages.$inferSelect>;

/** The labels of a `languages` row, as one object. */
export function labelsOf(row: typeof languages.$inferSelect): CardLabelsDraft {
  return Object.fromEntries(
    Object.entries(LABEL_COLUMNS).map(([key, column]) => [key, row[column]]),
  ) as CardLabelsDraft;
}

/** The columns to write for some labels. */
export function labelColumns(labels: Partial<CardLabelsDraft>) {
  return Object.fromEntries(
    Object.entries(labels).map(([key, value]) => [LABEL_COLUMNS[key as CardLabelKey], value]),
  ) as Partial<typeof languages.$inferInsert>;
}

export class D1LanguageRepository implements LanguageRepository {
  constructor(private readonly db: Db) {}

  async listAll(): Promise<LanguageRow[]> {
    const rows = await this.db
      .select()
      .from(languages)
      .orderBy(asc(languages.sortOrder), asc(languages.code));
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      nativeName: r.nativeName,
      nameHe: r.nameHe,
      dir: r.dir,
      script: r.script,
      isActive: r.isActive,
      sortOrder: r.sortOrder,
      labels: labelsOf(r),
    }));
  }
}
