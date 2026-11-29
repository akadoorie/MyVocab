import {
  countsQuerySchema,
  directionQuerySchema,
  startPracticeRequestSchema,
  type HomeResponse,
  type PracticeCounts,
  type StartPracticeResponse,
} from '@myvocab/contracts';
import { resolveStartDefaults } from '@myvocab/core';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { parseOrThrow, readJson } from '../lib/validate';
import { burstLimit, ipKey } from '../middleware/burst-limit';

/** Public endpoints (PRD §12.1). */
export const publicRoutes = new Hono<AppEnv>()
  /** Everything the home page needs, in one response. */
  .get('/home', burstLimit('RL_COUNTS', ipKey), async (c) => {
    const q = parseOrThrow(directionQuerySchema, c.req.query());
    const { settings, languages, topics, accounts, practices } = c.get('container');
    const [s, langs, cats, registeredUsers, user] = await Promise.all([
      settings.get(),
      languages.listAll(),
      topics.listAll(),
      accounts.registeredUsers(),
      c.get('currentUser')(),
    ]);
    const activeLangs = langs.filter((l) => l.isActive);
    const activeCats = cats.filter((x) => x.isActive);
    const defaults = resolveStartDefaults({
      settings: {
        defaults: {
          sourceLang: s['defaults.sourceLang'],
          targetLang: s['defaults.targetLang'],
          topicId: s['defaults.topicId'],
        },
        sizeOptions: s['practice.sizeOptions'],
        defaultSize: s['practice.defaultSize'],
        guestPracticeSize: s['guests.practiceSize'],
      },
      activeLanguages: activeLangs.map((l) => l.code),
      activeTopicIds: activeCats.map((x) => x.id),
      isGuest: false,
    });
    const direction = {
      langSource: q.langSource ?? defaults.sourceLang,
      langTarget: q.langTarget ?? defaults.targetLang,
    };
    const counts = await practices.counts(
      direction.langSource,
      direction.langTarget,
      await c.get('requester')(),
    );
    return c.json<HomeResponse>({
      languages: activeLangs.map(({ code, name, nativeName, dir }) => ({
        code,
        name,
        nativeName,
        dir,
      })),
      topics: activeCats.map(({ id, slug, name, nameHe }) => ({ id, slug, name, nameHe })),
      defaults: {
        langSource: defaults.sourceLang,
        langTarget: defaults.targetLang,
        topicId: defaults.topicId,
        size: defaults.size,
      },
      sizeOptions: s['practice.sizeOptions'],
      guest: { enabled: s['guests.enabled'], practiceSize: s['guests.practiceSize'] },
      continueSeconds: s['practice.continueSeconds'],
      nextSeconds: s['practice.nextSeconds'],
      maintenance: { enabled: s['maintenance.enabled'], message: s['maintenance.message'] },
      turnstileSiteKey: c.get('config').TURNSTILE_SITE_KEY,
      saved: { enabled: s['saved.enabled'] },
      user,
      registeredUsers: { count: registeredUsers, showFrom: s['stats.registeredUsersMin'] },
      direction,
      counts,
    });
  })
  /** The counts for another direction (when the languages change). */
  .get('/practices/counts', burstLimit('RL_COUNTS', ipKey), async (c) => {
    const q = parseOrThrow(countsQuerySchema, c.req.query());
    const counts = await c
      .get('container')
      .practices.counts(q.langSource, q.langTarget, await c.get('requester')());
    return c.json<PracticeCounts>(counts);
  })
  .post('/practices', burstLimit('RL_PRACTICES', ipKey), async (c) => {
    const body = parseOrThrow(startPracticeRequestSchema, await readJson(c.req));
    const result = await c.get('container').practices.start(body, await c.get('requester')());
    return c.json<StartPracticeResponse>(result);
  });
