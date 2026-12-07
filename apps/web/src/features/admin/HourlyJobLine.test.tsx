import { fireEvent, render, screen } from '@testing-library/react';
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
      'Hourly maintenance: OK · last run 12 min ago',
    );
  });

  it('Urgent when it is late, a step failed, or it never ran', () => {
    const { rerender } = render(<HourlyJobLine job={job(190)} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('Urgent · last run 3 h ago');
    rerender(<HourlyJobLine job={job(5, ['usage', 'learners'])} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent(
      'Urgent · last run 5 min ago · failed: Usage numbers, Learner numbers',
    );
    rerender(<HourlyJobLine job={null} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('Urgent · not run yet');
  });
});

describe('right after a deploy (D-195)', () => {
  it('waits quietly for the first run, then turns Urgent if none came within 2 hours', () => {
    const deployedAt = new Date(NOW - 20 * 60_000).toISOString();
    const { rerender } = render(<HourlyJobLine job={null} deployedAt={deployedAt} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('waiting for its first run');
    expect(screen.getByTestId('hourly-job')).not.toHaveTextContent('Urgent');
    const longAgo = new Date(NOW - 3 * 60 * 60_000).toISOString();
    rerender(<HourlyJobLine job={null} deployedAt={longAgo} now={NOW} />);
    expect(screen.getByTestId('hourly-job')).toHaveTextContent('Urgent · not run yet');
  });

  it('its tip says what it does', () => {
    render(<HourlyJobLine job={job(12)} now={NOW} />);
    const tip = screen.getByRole('button', { name: 'What is this? Hourly maintenance' });
    fireEvent.click(tip);
    expect(screen.getByRole('tooltip')).toHaveTextContent('empties the Trash');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
