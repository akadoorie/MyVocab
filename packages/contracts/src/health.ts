import { z } from 'zod';

/** GET /api/health (PRD §12.1). */
export const healthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/**
 * GET /api/version: the version deployed now (D-163), the same "1.N" the page was built with;
 * null where the deploy didn't set it (local). The logo compares it with the page's own.
 */
export const versionResponseSchema = z.object({ version: z.string().nullable() });

export type VersionResponse = z.infer<typeof versionResponseSchema>;
