import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HourlyJobLine } from './Dashboard';

const NOW = Date.UTC(2026, 11, 7, 12, 0);
const job = (minutesAgo: number, failed: string[] = []) => ({
  startedAt: NOW - minutesAgo * 60_000 - 5_000,
  finishedAt: NOW - minutesAgo * 60_000,
  failed,
});

describe('the hourly job’s line (FR-A2)', () => {
  it('OK when it ran within 2 hours and nothing failed', () => {
    render(<HourlyJobLine job={job(12)} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent(
      'Hourly job: OK · last run 12 min ago',
    );
  });

  it('Urgent when it is late, a step failed, or it never ran', () => {
    const { rerender } = render(<HourlyJobLine job={job(190)} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('Urgent · last run 3 h ago');
    rerender(<HourlyJobLine job={job(5, ['usage', 'learners'])} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent(
      'Urgent · last run 5 min ago · failed: usage, learners',
    );
    rerender(<HourlyJobLine job={null} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('Urgent · not run yet');
  });
});
