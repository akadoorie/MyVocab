import { describe, expect, it } from 'vitest';
import { e2ePort } from './e2e-port.mjs';

describe('e2ePort', () => {
  it('uses E2E_PORT when it is set', () => {
    expect(e2ePort('C:/x/MyVocab/.claude/worktrees/b', { E2E_PORT: '9000' })).toBe('9000');
  });

  it('uses 8788 in the main folder', () => {
    expect(e2ePort('/home/u/MyVocab', {})).toBe('8788');
  });

  it('gives each single-letter worktree its own port (a = 8788, b = 8798, c = 8808)', () => {
    expect(e2ePort('/home/u/MyVocab/.claude/worktrees/a', {})).toBe('8788');
    expect(e2ePort('C:\\Users\\u\\MyVocab\\.claude\\worktrees\\b', {})).toBe('8798');
    expect(e2ePort('/home/u/MyVocab/.claude/worktrees/C/', {})).toBe('8808');
  });

  it('gives other worktree names a fixed port above the single-letter range', () => {
    const port = Number(e2ePort('/home/u/MyVocab/.claude/worktrees/feature-x', {}));
    expect(port).toBe(Number(e2ePort('/elsewhere/.claude/worktrees/feature-x', {})));
    expect(port).toBeGreaterThanOrEqual(8788 + 260);
    expect(port % 10).toBe(8);
  });
});
