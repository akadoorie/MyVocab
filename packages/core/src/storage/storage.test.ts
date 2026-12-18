import { describe, expect, it } from 'vitest';
import {
  artifactKind,
  gauge,
  GITHUB_LIMITS,
  groupTables,
  STORAGE_GROUPS,
  tableGroup,
  worstStatus,
} from './storage';

describe('tableGroup', () => {
  it('gives each known table its type and anything else "other"', () => {
    expect(tableGroup('terms')).toBe('vocabulary');
    expect(tableGroup('term_cards')).toBe('derived');
    expect(tableGroup('user_known_terms')).toBe('learners');
    expect(tableGroup('audit_log')).toBe('admin');
    expect(tableGroup('usage_daily')).toBe('housekeeping');
    expect(tableGroup('something_new')).toBe('other');
    // Not a table, though every object has it.
    expect(tableGroup('constructor')).toBe('other');
  });
});

describe('gauge', () => {
  it('is amber from 70% and red from 90% of its limit', () => {
    expect(gauge(69, 100)).toEqual({ value: 69, limit: 100, percent: 69, status: 'ok' });
    expect(gauge(70, 100).status).toBe('warn');
    expect(gauge(89.9, 100).status).toBe('warn');
    expect(gauge(90, 100).status).toBe('danger');
    expect(gauge(120, 100)).toMatchObject({ percent: 120, status: 'danger' });
  });

  it('has no percent and stays ok without a limit', () => {
    expect(gauge(5e9, null)).toEqual({ value: 5e9, limit: null, percent: null, status: 'ok' });
    expect(gauge(5, 0)).toMatchObject({ percent: null, status: 'ok' });
  });

  it('uses GitHub’s published limits', () => {
    expect(gauge(0.7e9, GITHUB_LIMITS.repoRecommendedBytes).status).toBe('warn');
    expect(gauge(450e6, GITHUB_LIMITS.artifactsPrivateBytes).status).toBe('danger');
  });
});

describe('worstStatus', () => {
  it('is the worst one, ok when there are none', () => {
    expect(worstStatus([])).toBe('ok');
    expect(worstStatus(['ok', 'warn', 'ok'])).toBe('warn');
    expect(worstStatus(['warn', 'danger', 'ok'])).toBe('danger');
  });
});

describe('artifactKind', () => {
  it('drops a run number at the end only', () => {
    expect(artifactKind('full-backup-48080077420')).toBe('full-backup');
    expect(artifactKind('content-backup')).toBe('content-backup');
    expect(artifactKind('web-dist')).toBe('web-dist');
    expect(artifactKind('report-v2')).toBe('report-v2');
  });
});

describe('groupTables', () => {
  it('sums by type in page order, the biggest table first, without empty types', () => {
    const groups = groupTables([
      { table: 'audit_log', rows: 10, bytes: 500 },
      { table: 'terms', rows: 3, bytes: 100 },
      { table: 'meanings', rows: 2, bytes: 300 },
      { table: 'mystery', rows: 1, bytes: 7 },
    ]);
    expect(groups.map((g) => g.group)).toEqual(['vocabulary', 'admin', 'other']);
    expect(groups[0]).toMatchObject({ rows: 5, bytes: 400 });
    expect(groups[0]?.tables.map((t) => t.table)).toEqual(['meanings', 'terms']);
    expect(STORAGE_GROUPS.at(-1)).toBe('other');
  });
});
