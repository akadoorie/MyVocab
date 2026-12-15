import {
  CARD_FLAG_NOTE_MAX,
  CARD_FLAGS_MAX,
  type CardFlag,
  type CardFlagSave,
} from '@myvocab/contracts';
import { cleanText, type ReadyCard } from '@myvocab/core';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import type { CardFlagKey, D1CardFlagRepository } from '../../repositories/d1/card-flags';
import type { Actor, LanguageRepository } from '../../repositories/interfaces';

const fieldError = (path: string, message: string) =>
  new ValidationError(message, [{ path, message }]);

/**
 * Cards to fix (D-281): an admin practising flags a card (✎ → Flag for later) with a note, to fix
 * it later in the term editor; ✓ Fixed removes the flag. Also the card itself, as rebuilt after a
 * fix from the practice, so the practice can show it at once.
 */
export class CardFlagService {
  constructor(
    private readonly deps: {
      cardFlags: D1CardFlagRepository;
      languages: LanguageRepository;
      now?: () => number;
    },
  ) {}

  list(): Promise<CardFlag[]> {
    return this.deps.cardFlags.list();
  }

  /** A card is a live term and another language, the direction's target. */
  private async checkCard(key: CardFlagKey): Promise<void> {
    const lang = await this.deps.cardFlags.liveTermLang(key.termId);
    if (!lang) throw new NotFoundError('Term not found');
    const languages = await this.deps.languages.listAll();
    if (key.langTarget === lang || !languages.some((l) => l.code === key.langTarget)) {
      throw fieldError('langTarget', `Not a card of this term: "${key.langTarget}"`);
    }
  }

  async save(key: CardFlagKey, input: CardFlagSave, actor: Actor): Promise<CardFlag> {
    const note = cleanText(input.note ?? '');
    if (note.length > CARD_FLAG_NOTE_MAX) {
      throw fieldError('note', `Must be at most ${CARD_FLAG_NOTE_MAX} characters`);
    }
    await this.checkCard(key);
    const before = await this.deps.cardFlags.get(key);
    const saved = await this.deps.cardFlags.save(
      key,
      note || null,
      before,
      CARD_FLAGS_MAX,
      actor,
      (this.deps.now ?? Date.now)(),
    );
    if (!saved) {
      throw new ConflictError(`The list is full (${CARD_FLAGS_MAX}): fix some cards first`, {
        reason: 'full',
      });
    }
    const flag = (await this.list()).find(
      (f) => f.termId === key.termId && f.langTarget === key.langTarget,
    );
    if (!flag) throw new NotFoundError('Flag not found');
    return flag;
  }

  async delete(key: CardFlagKey, actor: Actor): Promise<void> {
    const deleted = await this.deps.cardFlags.delete(key, actor, (this.deps.now ?? Date.now)());
    if (!deleted) throw new NotFoundError('Flag not found');
  }

  /** The term's ready card for this target, as it is now; null when it isn't playable. */
  async card(key: CardFlagKey): Promise<ReadyCard | null> {
    await this.checkCard(key);
    return this.deps.cardFlags.readyCard(key);
  }
}
