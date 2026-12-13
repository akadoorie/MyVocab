import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Clearable } from './ClearableField';

function Box({
  start = '',
  onChange = () => {},
  multiline = false,
  readOnly = false,
  off = false,
}: {
  start?: string;
  onChange?: (value: string) => void;
  multiline?: boolean;
  readOnly?: boolean;
  off?: boolean;
}) {
  const [value, setValue] = useState(start);
  const props = {
    'aria-label': 'Name',
    value,
    readOnly,
    onChange: (e: { target: { value: string } }) => {
      setValue(e.target.value);
      onChange(e.target.value);
    },
  };
  return (
    <Clearable off={off}>{multiline ? <textarea {...props} /> : <input {...props} />}</Clearable>
  );
}

const clear = () => screen.queryByRole('button', { name: 'Clear Name' });

describe('Clearable (D-268)', () => {
  it('shows the ✕ only while the field has text', () => {
    render(<Box />);
    expect(clear()).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'abc' } });
    expect(clear()).toBeInTheDocument();
  });

  it("empties the field through its own onChange and keeps the focus in it; it isn't a Tab stop", () => {
    const onChange = vi.fn();
    render(<Box start="some text" onChange={onChange} />);
    const field = screen.getByRole('textbox', { name: 'Name' });
    expect(clear()).toHaveAttribute('tabindex', '-1');
    // Pressing the ✕ doesn't take the focus from the field.
    expect(fireEvent.mouseDown(clear()!)).toBe(false);
    fireEvent.click(clear()!);
    expect(field).toHaveValue('');
    expect(onChange).toHaveBeenCalledWith('');
    expect(field).toHaveFocus();
    expect(clear()).toBeNull();
  });

  it('works on a multi-line field too', () => {
    render(<Box start={'two\nlines'} multiline />);
    fireEvent.click(clear()!);
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('');
  });

  it('none on a read-only field, or where it is turned off', () => {
    const { unmount } = render(<Box start="text" readOnly />);
    expect(clear()).toBeNull();
    unmount();
    render(<Box start="text" off />);
    expect(clear()).toBeNull();
  });
});
