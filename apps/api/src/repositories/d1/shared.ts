import { sql, type SQL } from 'drizzle-orm';

/** Escapes LIKE wildcards; used with `ESCAPE '\'`. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Whether term `t` is in the given topic. The built-in "Other" (D-298) has no term_topics rows of
 * its own: its terms are those with no topic at all.
 */
export function inTopic(topicId: number): SQL {
  return sql`CASE WHEN EXISTS (SELECT 1 FROM topics WHERE id = ${topicId} AND builtin = 1)
    THEN NOT EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id)
    ELSE EXISTS (SELECT 1 FROM term_topics tt WHERE tt.term_id = t.id AND tt.topic_id = ${topicId}) END`;
}
