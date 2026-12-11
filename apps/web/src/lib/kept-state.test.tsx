import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { useKeptState } from './kept-state';

function Counter({ name }: { name: string }) {
  const [n, setN] = useKeptState(name, 0);
  return <button onClick={() => setN((v) => v + 1)}>{n}</button>;
}
const button = () => screen.getByRole('button');

describe('useKeptState (D-250)', () => {
  it('keeps the value when the page is re-mounted in place, time after time', () => {
    const page = (key: string) => (
      <StrictMode>
        <Counter key={key} name="a" />
      </StrictMode>
    );
    const { rerender } = render(page('he'));
    fireEvent.click(button());
    rerender(page('en'));
    expect(button()).toHaveTextContent('1');
    fireEvent.click(button());
    rerender(page('he'));
    rerender(page('en'));
    expect(button()).toHaveTextContent('2');
  });

  it('starts over once the page was left', () => {
    const { rerender } = render(<Counter name="a" />);
    fireEvent.click(button());
    rerender(<p>another page</p>);
    rerender(<Counter name="a" />);
    expect(button()).toHaveTextContent('0');
  });
});
