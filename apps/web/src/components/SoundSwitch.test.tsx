import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setSoundOn } from '../lib/sound';
import { SoundSwitch } from './SoundSwitch';

describe('SoundSwitch (D-185)', () => {
  afterEach(() => setSoundOn(true));

  it('shows the speaker with one wave when on and a red line across it when off, no words', () => {
    setSoundOn(true);
    render(<SoundSwitch />);
    const button = screen.getByTestId('sound-switch');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('sound-off-line')).not.toBeInTheDocument();
    expect(button).toHaveTextContent('');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('sound-off-line')).toHaveAttribute('stroke', 'var(--dontknow)');
    expect(button).toHaveTextContent('');
  });
});
