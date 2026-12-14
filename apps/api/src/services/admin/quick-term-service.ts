import {
  QUICK_TERM_NOTE_MAX,
  QUICK_TERMS_MAX,
  type QuickTerm,
  type QuickTermCreate,
} from '@myvocab/contracts';
import { cleanText, lettersKey, TERM_LIMITS } from '@myvocab/core';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import type { D1QuickTermRepository } from '../../repositories/d1/quick-terms';
import type { Actor, LanguageRepository } from '../../repositories/interfaces';

const isUniqueViolation = (e: unknown) =>
  String((e as Error)?.message ?? e).includes('UNIQUE constraint failed');

const fieldError = (path: string, message: string) =>
  new ValidationError(message, [{ path, message }]);

/**
 * Quick terms (D-274): a term typed in a hurry, maybe misspelled, kept until the admin makes a
 * real term from it ("Make a term" sends its id with the new term) or removes it.
 */
export class QuickTermService {
  constructor(
    private readonly deps: {
      quickTerms: D1QuickTermRepository;
      languages: LanguageRepository;
      now?: () => number;
      newId?: () => string;
    },
  ) {}

  list(): Promise<QuickTerm[]> {
    return this.deps.quickTerms.list();
  }

  async create(input: QuickTermCreate, actor: Actor): Promise<QuickTerm> {
    const languages = await this.deps.languages.listAll();
    const lang = input.lang.trim().toLowerCase();
    if (!languages.some((l) => l.code === lang)) {
      throw fieldError('lang', `Unknown language "${lang}"`);
    }
    const text = cleanText(input.text);
    const letters = lettersKey(text);
    if (letters.length === 0) throw fieldError('text', 'Text is required');
    if (text.length > TERM_LIMITS.textMax) {
      throw fieldError('text', `Must be at most ${TERM_LIMITS.textMax} characters`);
    }
    const note = cleanText(input.note ?? '');
    if (note.length > QUICK_TERM_NOTE_MAX) {
      throw fieldError('note', `Must be at most ${QUICK_TERM_NOTE_MAX} characters`);
    }

    const id = (this.deps.newId ?? (() => crypto.randomUUID()))();
    let added: boolean;
    try {
      added = await this.deps.quickTerms.insert(
        { id, lang, text, note: note || null, lettersText: letters },
        QUICK_TERMS_MAX,
        actor,
        (this.deps.now ?? Date.now)(),
      );
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ConflictError('Already in the list', { reason: 'duplicate' });
      }
      throw e;
    }
    if (!added) {
      throw new ConflictError(`The list is full (${QUICK_TERMS_MAX}): make terms or remove some`, {
        reason: 'full',
      });
    }
    const created = (await this.list()).find((q) => q.id === id);
    if (!created) throw new NotFoundError('Quick term not found');
    return created;
  }

  async delete(id: string, actor: Actor): Promise<void> {
    const deleted = await this.deps.quickTerms.delete(id, actor, (this.deps.now ?? Date.now)());
    if (!deleted) throw new NotFoundError('Quick term not found');
  }
}
