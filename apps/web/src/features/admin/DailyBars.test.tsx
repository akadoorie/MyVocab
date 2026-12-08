import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DailyBars, scaleTicks, scaleTop, splitParts } from './DailyBars';

describe('the daily chart’s scale', () => {
  it('rounds the top up to a tidy number; whole-number series keep whole ticks', () => {
    expect([1, 2, 3, 7, 10].map((m) => scaleTop(m, true))).toEqual([1, 2, 4, 8, 10]);
    expect([11, 350, 1_200, 45_000].map((m) => scaleTop(m, true))).toEqual([
      20, 400, 2_000, 60_000,
    ]);
    expect(scaleTop(2.3, false)).toBe(4);
    expect(scaleTop(0.3, false)).toBe(0.4);
    expect(scaleTop(0, true)).toBe(1);
    expect(scaleTicks(400, true)).toEqual([0, 200, 400]);
    expect(scaleTicks(1, true)).toEqual([0, 1]);
    expect(scaleTicks(2.5, false)).toEqual([0, 1.25, 2.5]);
  });

  it('labels 0, the middle and the top beside the bars', () => {
    const history = [
      { day: '2026-12-06', value: 120 },
      { day: '2026-12-07', value: 350 },
    ];
    const { container } = render(
      <DailyBars label="Cards" history={history} format={(n) => String(n)} />,
    );
    expect(screen.getByRole('img', { name: 'Cards' })).toBeVisible();
    const labels = [...container.querySelectorAll('[aria-hidden="true"] > span.absolute')].map(
      (el) => el.textContent,
    );
    expect(labels).toEqual(['0', '200', '400']);
  });

  it('a split series stacks guests, registered and other, with a legend (D-215)', () => {
    const history = [
      { day: '2026-12-06', value: 100, split: null },
      { day: '2026-12-07', value: 200, split: { guest: 120, registered: 70 } },
    ];
    const { container } = render(
      <DailyBars label="Requests" history={history} format={(n) => String(n)} />,
    );
    expect(screen.getByText('Guests')).toBeVisible();
    expect(screen.getByText('Registered')).toBeVisible();
    expect(screen.getByText('Other')).toBeVisible();
    // The day before the labels is all "other"; the split day has all three parts.
    const parts = [...container.querySelectorAll('[data-part]')].map((el) =>
      el.getAttribute('data-part'),
    );
    expect(parts).toEqual(['other', 'guest', 'registered', 'other']);
    const columns = container.querySelectorAll('rect[fill="transparent"]');
    fireEvent.mouseEnter(columns[1]!);
    expect(screen.getByText('07/12: 200 · guests 120 · registered 70 · other 10')).toBeVisible();
    fireEvent.mouseEnter(columns[0]!);
    expect(screen.getByText('06/12: 100 · not split')).toBeVisible();
  });

  it('the counted parts never draw past the total', () => {
    expect(splitParts(10, { guest: 8, registered: 5 })).toEqual({
      guest: 8,
      registered: 2,
      other: 0,
    });
    expect(splitParts(10, null)).toBeNull();
  });
});
