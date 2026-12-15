import {
  countsQuerySchema,
  directionQuerySchema,
  startPracticeRequestSchema,
  type HomeResponse,
  type PracticeCounts,
  type StartPracticeResponse,
} from '@myvocab/contracts';
import { offeredDirections, resolveCardLabels, resolveStartDefaults } from '@myvocab/core';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { parseOrThrow, readJson } from '../lib/validate';
import { burstLimit, ipKey } from '../middleware/burst-limit';

/** Public endpoints (PRD §12.1). */
export const publicRoutes = new Hono<AppEnv>()
  /** Everything the home page needs, in one response. */
  .get('/home', burstLimit('RL_COUNTS', ipKey), async (c) => {
    const q = parseOrThrow(directionQuerySchema, c.req.query());
    const { settings, languages, topics, accounts, practices, publicCache } = c.get('container');
    const siteKey = c.get('config').TURNSTILE_SITE_KEY;
    // The same for everyone: cached briefly. The user and their own counts are added after. A change
    // of shape needs a new key, so a copy cached before the release is never served after it.
    const shared = await publicCache('home:2', async () => {
      const [s, langs, cats, registeredUsers] = await Promise.all([
        settings.get(),
        languages.listAll(),
        topics.listAll(),
        accounts.registeredUsers(),
      ]);
      const activeLangs = langs.filter((l) => l.isActive);
      const english = langs.find((l) => l.code === 'en');
      const activeCodes = activeLangs.map((l) => l.code);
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
          directionsOff: s['directions.off'],
        },
        activeLanguages: activeCodes,
        activeTopicIds: activeCats.map((x) => x.id),
        isGuest: false,
      });
      return {
        languages: activeLangs.map(({ code, name, nativeName, nameHe, dir, labels }) => ({
          code,
          name,
          nativeName,
          nameHe,
          dir,
          // English where the language has none, from the English row's own (D-229).
          labels: resolveCardLabels(labels, english?.labels),
        })),
        directions: offeredDirections(activeCodes, s['directions.off']),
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
        knockMinutes: s['practice.knockMinutes'],
        idleExitMinutes: s['practice.idleExitMinutes'],
        maintenance: { enabled: s['maintenance.enabled'], message: s['maintenance.message'] },
        turnstileSiteKey: siteKey,
        saved: { enabled: s['saved.enabled'] },
        registeredUsers: { count: registeredUsers, showFrom: s['stats.registeredUsersMin'] },
      } satisfies Omit<HomeResponse, 'user' | 'direction' | 'counts'>;
    });
    const direction = {
      langSource: q.langSource ?? shared.defaults.langSource,
      langTarget: q.langTarget ?? shared.defaults.langTarget,
    };
    const [user, requester] = await Promise.all([c.get('currentUser')(), c.get('requester')()]);
    // The default direction needs no check: a cached copy may be a minute behind a change in Languages,
    // and the home page must open all the same.
    const counts =
      q.langSource || q.langTarget
        ? await practices.counts(direction.langSource, direction.langTarget, requester)
        : await practices.countsOf(direction.langSource, direction.langTarget, requester);
    return c.json<HomeResponse>({ ...shared, user, direction, counts });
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
