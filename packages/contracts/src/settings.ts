import { z } from 'zod';

/** Admin-editable runtime settings with their defaults (PRD §7.7). */
export const settingsSchema = z.object({
  'defaults.sourceLang': z.string().default('en'),
  'defaults.targetLang': z.string().default('he'),
  /**
   * The practice directions turned off, e.g. "ar:en" (D-259). Changed on the Languages page only
   * (PUT /api/admin/languages/directions), never with the other settings.
   */
  'directions.off': z.array(z.string().regex(/^[a-z0-9-]+:[a-z0-9-]+$/)).default([]),
  'defaults.topicId': z.number().int().positive().nullable().default(null),
  'practice.sizeOptions': z
    .array(z.number().int().min(1).max(200))
    .min(1)
    .max(10)
    .default([10, 20, 30, 40, 50]),
  'practice.defaultSize': z.number().int().min(1).default(10),
  'practice.maxSize': z.number().int().min(1).max(200).default(50),
  /** The break between rounds moves on by itself after this many seconds; 0 = never (D-068). */
  'practice.continueSeconds': z.number().int().min(0).max(30).default(10),
  /** After "I don't know", Next moves on by itself after this many seconds; 0 = never (D-069). */
  'practice.nextSeconds': z.number().int().min(0).max(30).default(10),
  /** An idle practice knocks on the card after this many minutes, and again every as many; 0 = never (D-138). */
  'practice.knockMinutes': z.number().int().min(0).max(60).default(2),
  /** An idle practice ends and goes Home after this many minutes; what was marked is kept (D-138). */
  'practice.idleExitMinutes': z.number().int().min(5).max(480).default(60),
  'guests.enabled': z.boolean().default(true),
  'guests.practiceSize': z.number().int().min(1).max(50).default(5),
  /** Per hashed network address, per UTC day (D-191). */
  'guests.practicesPerDay': z.number().int().min(1).max(1000).default(10),
  'users.cardsPerDay': z.number().int().min(1).max(100000).default(500),
  /** "Registered users: N" shows on the home page from this count; admins always see it (D-082). */
  'stats.registeredUsersMin': z.number().int().min(0).max(1_000_000).default(100),
  'maintenance.enabled': z.boolean().default(false),
  'maintenance.message': z.string().max(280).default(''),
  'trash.retentionHours': z.number().int().min(1).max(720).default(24),
  /** Saving cards on / off for everyone; viewing and removing still work when off (FR-L81). */
  'saved.enabled': z.boolean().default(true),
  /** Saved cards per learner unless the user has their own limit (FR-L83, FR-A43). */
  'saved.limitDefault': z.number().int().min(1).max(10_000).default(300),
  /** Save/unsave actions per learner per UTC day (FR-L83, §14.3). */
  'saved.dailyChangesMax': z.number().int().min(1).max(100_000).default(500),
  /** The Cloudflare plan the account is on: picks the limits on the Usage page (FR-A81, D-189). */
  'cloudflare.plan': z.enum(['free', 'paid']).default('free'),
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingKey = keyof Settings;
export const SETTING_KEYS = Object.keys(settingsSchema.shape) as SettingKey[];

type SettingsShape = typeof settingsSchema.shape;
type EditableKey = Exclude<SettingKey, 'directions.off'>;
const EDITABLE_KEYS = SETTING_KEYS.filter((key): key is EditableKey => key !== 'directions.off');

/**
 * PUT /api/admin/settings: any subset of the settings, without defaults (a missing key keeps its
 * current value). Cross-field rules (e.g. `practice.defaultSize` in `practice.sizeOptions`, default
 * languages active) are checked by the server against the merged result (FR-A50).
 */
export const settingsUpdateSchema = z
  .object(
    Object.fromEntries(
      EDITABLE_KEYS.map((key) => [key, settingsSchema.shape[key].unwrap().optional()]),
    ) as { [K in EditableKey]: z.ZodOptional<ReturnType<SettingsShape[K]['unwrap']>> },
  )
  .strict();
export type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;
