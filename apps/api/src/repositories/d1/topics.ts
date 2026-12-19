import { asc } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { topics } from '../../db/schema';
import type { TopicRepository, TopicRow } from '../interfaces';

export class D1TopicRepository implements TopicRepository {
  constructor(private readonly db: Db) {}

  async listAll(): Promise<TopicRow[]> {
    return (
      this.db
        .select({
          id: topics.id,
          slug: topics.slug,
          name: topics.name,
          nameHe: topics.nameHe,
          isActive: topics.isActive,
          sortOrder: topics.sortOrder,
          excludesTopicId: topics.excludesTopicId,
          builtin: topics.builtin,
        })
        .from(topics)
        // "Other" (built in) always comes last.
        .orderBy(asc(topics.builtin), asc(topics.sortOrder), asc(topics.name))
    );
  }
}
