import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERSONAL_TABLES } from './lib/export-data';

/**
 * BACKUP-POLICY.md is the one place for the backup policy (D-270). It must name every table the
 * no-personal-data export leaves out, so a new personal table can't slip past the policy.
 */
const policy = readFileSync(
  path.join(import.meta.dirname, '..', '..', '..', 'BACKUP-POLICY.md'),
  'utf8',
);

describe('BACKUP-POLICY.md', () => {
  it.each(PERSONAL_TABLES)(
    'names the personal table %s as left out of the content snapshot',
    (table) => {
      expect(policy).toContain(`\`${table}\``);
    },
  );
});
