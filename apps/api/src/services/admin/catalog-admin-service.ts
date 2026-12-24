import type {
  AdminLanguageList,
  AdminTopic,
  AdminTopicName,
  DirectionSwitch,
  LanguageCreate,
  LanguagePatch,
} from '@myvocab/contracts';
import {
  directionKey,
  EMPTY_CARD_LABELS,
  isSupportedScript,
  offeredDirections,
  resolveDefaultDirection,
  type CardLabelKey,
} from '@myvocab/core';
import { ConflictError, NotFoundError, ValidationError } from '../../middleware/errors';
import type {
  Actor,
  AdminTopicRepository,
  AdminLanguageRepository,
  AdminSettingsRepository,
  LanguageChanges,
  LanguageRepository,
} from '../../repositories/interfaces';
import type { SettingsService } from '../settings-service';

/** The built-in "Other" (D-298) holds the terms with no topic; it can't be changed or deleted. */
const builtinError = (name: string) =>
  new ConflictError(`“${name}” is built in: it can't be changed or deleted`, { reason: 'builtin' });

/** Topics (FR-A30) and languages (FR-A35). Every change is audited in the same batch. */
export class CatalogAdminService {
  constructor(
    private readonly deps: {
      topics: AdminTopicRepository;
      languages: LanguageRepository;
      adminLanguages: AdminLanguageRepository;
      settings: SettingsService;
      settingsWriter: AdminSettingsRepository;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  listTopics(): Promise<AdminTopic[]> {
    return this.deps.topics.listWithCounts();
  }

  /** The topics without their term counts: what the term editor and the filters need. */
  listTopicNames(): Promise<AdminTopicName[]> {
    return this.deps.topics.listNames();
  }

  private async assertSlugFree(slug: string, exceptId?: number): Promise<void> {
    const existing = await this.deps.topics.findBySlug(slug);
    if (existing && existing.id !== exceptId) {
      throw new ConflictError(`The slug "${slug}" is already used`, { reason: 'duplicate' });
    }
  }

  async createTopic(
    input: {
      slug: string;
      name: string;
      nameHe?: string | null | undefined;
      isActive?: boolean | undefined;
    },
    actor: Actor,
  ): Promise<AdminTopic> {
    await this.assertSlugFree(input.slug);
    const id = await this.deps.topics.create(
      {
        slug: input.slug,
        name: input.name,
        nameHe: input.nameHe || null,
        isActive: input.isActive ?? true,
      },
      actor,
      this.now(),
    );
    const created = await this.deps.topics.get(id);
    if (!created) throw new NotFoundError('Topic not found');
    return created;
  }

  async updateTopic(
    id: number,
    patch: {
      slug?: string | undefined;
      name?: string | undefined;
      /** '' or null clears it (the Hebrew UI then shows `name`). */
      nameHe?: string | null | undefined;
      isActive?: boolean | undefined;
      excludesTopicId?: number | null | undefined;
    },
    actor: Actor,
  ): Promise<AdminTopic> {
    const current = await this.deps.topics.get(id);
    if (!current) throw new NotFoundError('Topic not found');
    if (current.builtin) throw builtinError(current.name);
    if (patch.excludesTopicId !== undefined && patch.excludesTopicId !== current.excludesTopicId) {
      await this.setExclusion(current, patch.excludesTopicId, actor);
    }
    const changes: Partial<{
      slug: string;
      name: string;
      nameHe: string | null;
      isActive: boolean;
    }> = {};
    const audit: Record<string, { before: unknown; after: unknown }> = {};
    for (const key of ['slug', 'name', 'nameHe', 'isActive'] as const) {
      const value =
        key === 'nameHe' && patch.nameHe !== undefined ? patch.nameHe || null : patch[key];
      if (value !== undefined && value !== current[key]) {
        Object.assign(changes, { [key]: value });
        audit[key] = { before: current[key], after: value };
      }
    }
    if (Object.keys(changes).length === 0) return (await this.deps.topics.get(id)) ?? current;
    if (changes.slug) await this.assertSlugFree(changes.slug, id);
    const ok = await this.deps.topics.update(
      id,
      changes,
      actor,
      { action: 'topic.update', details: { changes: audit } },
      this.now(),
    );
    if (!ok) throw new NotFoundError('Topic not found');
    return (await this.deps.topics.get(id)) ?? current;
  }

  /**
   * "Can't be combined with" (D-046): pairs two topics, both ways. Refused while some terms are
   * in both (remove one of the two from them first).
   */
  private async setExclusion(
    current: AdminTopic,
    partnerId: number | null,
    actor: Actor,
  ): Promise<void> {
    if (partnerId !== null) {
      if (partnerId === current.id) {
        throw new ValidationError("A topic can't exclude itself", [
          { path: 'excludesTopicId', message: "A topic can't exclude itself" },
        ]);
      }
      const partner = await this.deps.topics.get(partnerId);
      if (!partner) throw new NotFoundError('Topic not found');
      if (partner.builtin) throw builtinError(partner.name);
      const inBoth = await this.deps.topics.countInBoth(current.id, partnerId);
      if (inBoth > 0) {
        throw new ConflictError(
          `${inBoth} ${inBoth === 1 ? 'term is' : 'terms are'} in both “${current.name}” and “${partner.name}”. Remove one of the two topics from ${inBoth === 1 ? 'it' : 'them'} first.`,
          { reason: 'in_both', termCount: inBoth },
        );
      }
    }
    await this.deps.topics.setExclusion(
      current.id,
      partnerId,
      actor,
      {
        action: 'topic.update',
        details: {
          changes: { excludesTopicId: { before: current.excludesTopicId, after: partnerId } },
        },
      },
      this.now(),
    );
  }

  /** Blocked while terms still use the topic (deactivate it instead). */
  async deleteTopic(id: number, actor: Actor): Promise<void> {
    const current = await this.deps.topics.get(id);
    if (!current) throw new NotFoundError('Topic not found');
    if (current.builtin) throw builtinError(current.name);
    const blocked = () =>
      new ConflictError(
        `“${current.name}” is used by ${current.termCount} ${current.termCount === 1 ? 'term' : 'terms'}. Deactivate it instead, or remove it from those terms first.`,
        { reason: 'in_use', termCount: current.termCount },
      );
    if (current.termCount > 0) throw blocked();
    const ok = await this.deps.topics.delete(
      id,
      actor,
      { action: 'topic.delete', details: { snapshot: current } },
      this.now(),
    );
    if (!ok) throw blocked();
  }

  /**
   * The given topics come first, in that order; the others follow in their current order. The
   * built-in "Other" isn't ordered: it is always last.
   */
  async reorderTopics(ids: readonly number[], actor: Actor): Promise<AdminTopic[]> {
    const current = (await this.deps.topics.listWithCounts())
      .filter((c) => !c.builtin)
      .map((c) => c.id);
    const known = new Set(current);
    const first = [...new Set(ids)].filter((id) => known.has(id));
    const rest = current.filter((id) => !first.includes(id));
    await this.deps.topics.reorder([...first, ...rest], actor, this.now());
    return this.deps.topics.listWithCounts();
  }

  /** Every language, and every direction between them (D-259); `off` when it was just changed. */
  async listLanguages(off?: readonly string[]): Promise<AdminLanguageList> {
    const [languages, directions, settings] = await Promise.all([
      this.deps.languages.listAll(),
      this.deps.adminLanguages.directionCards(),
      this.deps.settings.get(),
    ]);
    const turnedOff = off ?? settings['directions.off'];
    return {
      languages: languages.map((l) => ({
        code: l.code,
        name: l.name,
        nativeName: l.nativeName,
        nameHe: l.nameHe,
        dir: l.dir,
        script: l.script,
        isActive: l.isActive,
        sortOrder: l.sortOrder,
        labels: l.labels,
      })),
      directions: directions.map((d) => ({
        ...d,
        isOn: !turnedOff.includes(directionKey(d.langSource, d.langTarget)),
      })),
    };
  }

  /**
   * Turns one direction on or off for learners and guests (D-259). Its cards, and what learners
   * marked or saved in it, stay. The default direction can't be turned off, so one always stays on.
   */
  async setDirection(input: DirectionSwitch, actor: Actor): Promise<AdminLanguageList> {
    const [languages, settings] = await Promise.all([
      this.deps.languages.listAll(),
      this.deps.settings.get(),
    ]);
    const nameOf = (code: string) => {
      const language = languages.find((l) => l.code === code);
      if (!language) throw new NotFoundError('Language not found');
      return language.name;
    };
    const name = `${nameOf(input.langSource)} → ${nameOf(input.langTarget)}`;
    const key = directionKey(input.langSource, input.langTarget);
    const off = settings['directions.off'];
    if (off.includes(key) !== input.isOn) return this.listLanguages();
    if (!input.isOn) {
      const stored = {
        langSource: settings['defaults.sourceLang'],
        langTarget: settings['defaults.targetLang'],
      };
      // The stored default, and the one used in its place while one of its languages is inactive.
      const active = languages.filter((l) => l.isActive).map((l) => l.code);
      const inUse = resolveDefaultDirection(stored, active, off);
      if ([stored, inUse].some((d) => directionKey(d.langSource, d.langTarget) === key)) {
        throw new ConflictError(
          `${name} is the default direction. Choose another default in Settings first.`,
          { reason: 'default_direction' },
        );
      }
    }
    const next = input.isOn ? off.filter((k) => k !== key) : [...off, key].sort();
    const state = (isOn: boolean) => (isOn ? 'on' : 'off');
    await this.deps.settingsWriter.write(
      { 'directions.off': next },
      actor,
      {
        action: 'direction.update',
        details: {
          changes: { [name]: { before: state(!input.isOn), after: state(input.isOn) } },
        },
      },
      this.now(),
    );
    return this.listLanguages(next);
  }

  /**
   * Adds a language (D-027). It starts inactive, so its content can be prepared before learners
   * see it. The code, direction and script are fixed from then on.
   */
  async createLanguage(input: LanguageCreate, actor: Actor): Promise<AdminLanguageList> {
    if (!isSupportedScript(input.script)) {
      throw new ValidationError('Invalid language', [
        {
          path: 'script',
          message: `Unknown script "${input.script}". Use a code such as Latn, Hebr, Arab or Cyrl.`,
        },
      ]);
    }
    const all = await this.deps.languages.listAll();
    const taken = () =>
      new ConflictError(`The language code "${input.code}" is already used`, {
        reason: 'duplicate',
      });
    if (all.some((l) => l.code === input.code)) throw taken();
    const created = await this.deps.adminLanguages.create(
      { ...input, labels: { ...EMPTY_CARD_LABELS, ...input.labels } },
      actor,
      this.now(),
    );
    if (!created) throw taken();
    return this.listLanguages();
  }

  /**
   * Deletes a language (D-295): only an inactive one that nothing uses (terms, in Trash too, glosses,
   * literals, quick terms, card flags, learners' known or saved cards) and that isn't in the default
   * direction. Its stored gaps and other derived rows go with it, and its directions leave the
   * turned-off list.
   */
  async deleteLanguage(code: string, actor: Actor): Promise<AdminLanguageList> {
    const [all, settings] = await Promise.all([
      this.deps.languages.listAll(),
      this.deps.settings.get(),
    ]);
    const language = all.find((l) => l.code === code);
    if (!language) throw new NotFoundError('Language not found');
    if (language.isActive) {
      throw new ConflictError(`Turn ${language.name} off first, then delete it.`, {
        reason: 'active',
      });
    }
    if ([settings['defaults.sourceLang'], settings['defaults.targetLang']].includes(code)) {
      throw new ConflictError(
        `${language.name} is in the default direction. Choose another default in Settings first.`,
        { reason: 'default_direction' },
      );
    }
    const inUse = () => this.inUse(language.name, code);
    await inUse();
    const off = settings['directions.off'].filter((key) => !key.split(':').includes(code));
    const snapshot = { ...language };
    const deleted = await this.deps.adminLanguages.delete(
      code,
      off,
      actor,
      { action: 'language.delete', details: { snapshot } },
      this.now(),
    );
    if (!deleted) {
      await inUse(); // used since the check
      throw new ConflictError('The language could not be deleted. Reload and try again.');
    }
    return this.listLanguages(off);
  }

  /** Refuses with what still uses the language, if anything does. */
  private async inUse(name: string, code: string): Promise<void> {
    const u = await this.deps.adminLanguages.usage(code);
    const count = (n: number, one: string, many: string) =>
      n > 0 ? [`${n} ${n === 1 ? one : many}`] : [];
    const uses = [
      ...count(u.terms, 'term', 'terms'),
      ...count(u.glosses, 'gloss', 'glosses'),
      ...count(u.literals, 'literal translation', 'literal translations'),
      ...count(u.quickTerms, 'quick term', 'quick terms'),
      ...count(u.cardFlags, 'card flag', 'card flags'),
      ...count(u.known, 'known card', 'known cards'),
      ...count(u.saved, 'saved card', 'saved cards'),
    ];
    if (uses.length === 0) return;
    const list = uses.length === 1 ? uses[0] : `${uses.slice(0, -1).join(', ')} and ${uses.at(-1)}`;
    throw new ConflictError(
      `${name} is still used by ${list} (Trash included). Only a language nothing uses can be deleted.`,
      { reason: 'in_use', ...u },
    );
  }

  /**
   * Activate / deactivate, rename, or change card labels (D-229; only the ones that differ are
   * written). At least one language stays active, with a direction that is on (the start card needs
   * one).
   */
  async updateLanguage(
    code: string,
    patch: LanguagePatch,
    actor: Actor,
  ): Promise<AdminLanguageList> {
    const all = await this.deps.languages.listAll();
    const language = all.find((l) => l.code === code);
    if (!language) throw new NotFoundError('Language not found');
    const changes: LanguageChanges = {};
    for (const key of ['name', 'nativeName', 'nameHe', 'isActive'] as const) {
      const value = patch[key];
      if (value !== undefined && value !== language[key]) Object.assign(changes, { [key]: value });
    }
    const labels = Object.fromEntries(
      Object.entries(patch.labels ?? {}).filter(
        ([key, value]) => value !== undefined && value !== language.labels[key as CardLabelKey],
      ),
    );
    if (Object.keys(labels).length > 0) changes.labels = labels;
    if (Object.keys(changes).length === 0) return this.listLanguages();
    // The Hebrew UI names every language in Hebrew (D-280): none is turned on without that name.
    if (changes.isActive === true && !(changes.nameHe ?? language.nameHe)) {
      throw new ConflictError('Add its Hebrew name first (Edit), then turn it on.', {
        reason: 'name_he_missing',
      });
    }
    if (changes.isActive === false) {
      const left = all.filter((l) => l.isActive && l.code !== code).map((l) => l.code);
      if (left.length === 0) throw new ConflictError('At least one language must stay active');
      const { 'directions.off': off } = await this.deps.settings.get();
      if (offeredDirections(left, off).length === 0) {
        throw new ConflictError(
          'No direction would be left to practise. Turn one on between the other languages first.',
        );
      }
    }
    await this.deps.adminLanguages.update(code, changes, actor, this.now());
    return this.listLanguages();
  }
}
