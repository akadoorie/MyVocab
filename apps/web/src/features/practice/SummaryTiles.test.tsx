import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setSoundOn } from '../../lib/sound';
import { makeCard } from '../../test/fixtures';
import { Summary, TILE_INVITE_AGAIN_MS, TILE_INVITE_MS } from './PracticeScreens';
import type { SummaryTermLists } from './SummaryTerms';

function allowMotion(allowed: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: allowed && query.includes('no-preference'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

const card = makeCard(1);
const terms: SummaryTermLists = {
  alreadyKnew: [{ id: card.termId, text: 'sample-1', round: 1, meanings: ['מילה-1'], card }],
  learned: [{ id: card.termId, text: 'sample-1', round: 2, meanings: ['מילה-1'], card }],
};

function summary(celebrate: boolean) {
  render(
    <Summary
      summary={{ totalCards: 2, rounds: 2, alreadyKnew: 1, learnedHere: 1 }}
      terms={terms}
      isGuest={false}
      onNewPractice={vi.fn()}
      onHome={vi.fn()}
      onBack={vi.fn()}
      celebrate={celebrate}
      onCelebrated={vi.fn()}
    />,
  );
  return () => screen.getAllByTestId('summary-tile');
}

beforeEach(() => {
  vi.useFakeTimers();
  setSoundOn(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the term tiles look and act like buttons (D-180)', () => {
  it('both tiles have the button look; after the crown lands, they start pressing themselves', () => {
    allowMotion(true);
    const tiles = summary(true);
    expect(tiles()).toHaveLength(2);
    for (const tile of tiles()) expect(tile).toHaveClass('summary-tile');
    expect(tiles()[0]).not.toHaveClass('summary-tile--invite');
    act(() => vi.advanceTimersByTime(TILE_INVITE_MS));
    for (const tile of tiles()) expect(tile).toHaveClass('summary-tile--invite');
  });

  it('on a later visit (after Back), they start pressing soon after the summary appears (D-181)', () => {
    allowMotion(true);
    const later = summary(false);
    for (const tile of later()) expect(tile).not.toHaveClass('summary-tile--invite');
    act(() => vi.advanceTimersByTime(TILE_INVITE_AGAIN_MS));
    for (const tile of later()) expect(tile).toHaveClass('summary-tile--invite');
  });

  it('with "reduce motion", the look stays but nothing moves', () => {
    allowMotion(false);
    const tiles = summary(true);
    act(() => vi.advanceTimersByTime(TILE_INVITE_MS));
    for (const tile of tiles()) {
      expect(tile).toHaveClass('summary-tile');
      expect(tile).not.toHaveClass('summary-tile--invite');
    }
  });
});
