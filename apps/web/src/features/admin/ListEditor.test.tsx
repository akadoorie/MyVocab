import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/Toast';
import { emphasisIssue } from '@myvocab/core';
import { ListEditor } from './ListEditor';

// Synthetic entries only.
function Harness({
  initial,
  save,
  validate,
}: {
  initial: string[];
  save?: (next: string[]) => boolean;
  validate?: (entry: string) => string | null;
}) {
  const [entries, setEntries] = useState(initial);
  return (
    <ListEditor
      label="Hints"
      entries={entries}
      lang="en"
      dir="ltr"
      maxEntries={3}
      maxLength={50}
      {...(validate ? { validate } : {})}
      onSave={async (next) => {
        const ok = save ? save(next) : true;
        if (ok) setEntries(next);
        return ok;
      }}
    />
  );
}

function setup(
  initial: string[],
  save?: (next: string[]) => boolean,
  validate?: (entry: string) => string | null,
) {
  const spy = vi.fn(save ?? (() => true));
  render(
    <ToastProvider>
      <Harness initial={initial} save={spy} {...(validate ? { validate } : {})} />
    </ToastProvider>,
  );
  return spy;
}

const items = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((li) => li.textContent);

describe('ListEditor (FR-A12)', () => {
  it('hints: the term is bold in each row, and a row without it says so (D-175)', () => {
    render(
      <ToastProvider>
        <ListEditor
          label="Hints"
          entries={['It costs an arm and a leg.', 'Very pricey.', 'A **pricey** thing.']}
          emphasisTerm="cost an arm and a leg"
          lang="en"
          dir="ltr"
          maxEntries={5}
          maxLength={50}
          onSave={async () => true}
        />
      </ToastProvider>,
    );
    const [found, missing, marked] = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(within(found!).getByText('costs an arm and a leg').tagName).toBe('STRONG');
    expect(found).not.toHaveTextContent('Term not found');
    expect(missing).toHaveTextContent('Term not found');
    // Its own marks: shown as typed, and no note.
    expect(marked).toHaveTextContent('A **pricey** thing.');
    expect(marked).not.toHaveTextContent('Term not found');
  });

  it('help about what to type sits under the field and describes it', () => {
    render(
      <ToastProvider>
        <ListEditor
          label="Hints"
          entries={[]}
          lang="en"
          dir="ltr"
          maxEntries={5}
          maxLength={100}
          onSave={() => Promise.resolve(true)}
          fieldHelp="Wrap words in ** to make them bold on the card."
        />
      </ToastProvider>,
    );
    const input = screen.getByLabelText('Add to hints and press Enter');
    const help = screen.getByText('Wrap words in ** to make them bold on the card.');
    expect(input).toHaveAccessibleDescription('Wrap words in ** to make them bold on the card.');
    expect(input.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('adds an entry with Enter and clears the input', async () => {
    const save = setup(['alpha']);
    const input = screen.getByLabelText('Add to hints and press Enter');
    fireEvent.change(input, { target: { value: '  beta  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(save).toHaveBeenCalledWith(['alpha', 'beta']));
    await waitFor(() => expect(input).toHaveValue(''));
  });

  it('Cancel next to Add empties the new-entry field, saving nothing', () => {
    const save = setup(['alpha']);
    const input = screen.getByLabelText('Add to hints and press Enter');
    const cancel = screen.getByRole('button', { name: 'Cancel the new hints entry' });
    expect(cancel).toBeDisabled();
    fireEvent.change(input, { target: { value: 'half-typed' } });
    expect(cancel).toBeEnabled();
    fireEvent.click(cancel);
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    expect(cancel).toBeDisabled();
    expect(save).not.toHaveBeenCalled();
  });

  it('a problem with an entry shows in red under its field, keeps the text and saves nothing', () => {
    const save = setup(['alpha'], undefined, emphasisIssue);
    const input = screen.getByLabelText('Add to hints and press Enter');
    fireEvent.change(input, { target: { value: 'An **unclosed hint' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/pairs/);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveValue('An **unclosed hint');
    expect(save).not.toHaveBeenCalled();
    // Cancel empties the field and clears the problem.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the new hints entry' }));
    expect(input).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(input).not.toHaveAttribute('aria-invalid');
    fireEvent.change(input, { target: { value: 'An **unclosed hint' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toBeVisible();
    // Typing again clears it; a fixed entry saves.
    fireEvent.change(input, { target: { value: 'A **closed** hint' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(save).toHaveBeenCalledWith(['alpha', 'A **closed** hint']);
  });

  it('edits in place: Enter saves, Escape cancels', async () => {
    const save = setup(['alpha', 'beta']);
    fireEvent.click(screen.getByRole('button', { name: 'Edit “alpha”' }));
    const editor = screen.getByRole('textbox', { name: 'Edit “alpha”' });
    fireEvent.change(editor, { target: { value: 'gamma' } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Edit “alpha”' }));
    const again = screen.getByRole('textbox', { name: 'Edit “alpha”' });
    fireEvent.change(again, { target: { value: 'gamma' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() => expect(save).toHaveBeenCalledWith(['gamma', 'beta']));
  });

  it('edits in place with the Save and Cancel buttons; clicking away keeps the edit', async () => {
    const save = setup(['alpha', 'beta']);
    fireEvent.click(screen.getByRole('button', { name: 'Edit “alpha”' }));
    const editor = screen.getByRole('textbox', { name: 'Edit “alpha”' });
    fireEvent.change(editor, { target: { value: 'gamma' } });
    fireEvent.blur(editor);
    expect(screen.getByRole('textbox', { name: 'Edit “alpha”' })).toHaveValue('gamma');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Edit “alpha”' })).toBeNull();
    expect(save).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Edit “alpha”' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit “alpha”' }), {
      target: { value: 'delta' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(['delta', 'beta']));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBeNull());
  });

  it('deletes at once and Undo re-adds the entry at its place', async () => {
    const save = setup(['alpha', 'beta', 'gamma']);
    fireEvent.click(screen.getByRole('button', { name: 'Delete “beta”' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(['alpha', 'gamma']));
    // Its row stays where it was, faded, with Undo where ✕ was (D-174), and the focus on it.
    const removed = await screen.findByTestId('list-removed');
    expect(removed).toHaveTextContent('Deleted “beta”');
    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(rows.map((li) => li.dataset.testid ?? '')).toEqual(['', 'list-removed', '']);
    const undo = within(removed).getByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    fireEvent.click(undo);
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(['alpha', 'beta', 'gamma']));
    await waitFor(() => expect(items()).toHaveLength(3));
    expect(screen.queryByTestId('list-removed')).toBeNull();
  });

  it('the Undo row goes after 7 seconds; the last entry deleted keeps the list until then', async () => {
    // A clock that runs by itself (for the save's promise) and can be pushed ahead.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      setup(['alpha']);
      fireEvent.click(screen.getByRole('button', { name: 'Delete “alpha”' }));
      const removed = await screen.findByTestId('list-removed');
      // Undo takes the focus as the 7 seconds start.
      await waitFor(() => expect(within(removed).getByRole('button')).toHaveFocus());
      act(() => vi.advanceTimersByTime(6800));
      expect(screen.getByTestId('list-removed')).toBeVisible();
      act(() => vi.advanceTimersByTime(400));
      expect(screen.queryByTestId('list-removed')).toBeNull();
      expect(screen.getByText('No entries yet.')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reorders with the ↑/↓ buttons', async () => {
    const save = setup(['alpha', 'beta']);
    expect(screen.getByRole('button', { name: 'Move “alpha” up' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move “alpha” down' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(['beta', 'alpha']));
  });

  it('keeps the list and the typed text when a save fails', async () => {
    const save = setup(['alpha'], () => false);
    const input = screen.getByLabelText('Add to hints and press Enter');
    fireEvent.change(input, { target: { value: 'beta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(input).toHaveValue('beta');
    expect(items()).toHaveLength(1);
  });

  it('stops adding at the maximum', () => {
    setup(['a', 'b', 'c']);
    expect(screen.queryByLabelText('Add to hints and press Enter')).toBeNull();
    expect(screen.getByText('At most 3 entries')).toBeVisible();
  });
});

describe('copying an entry', () => {
  it('⧉ copies the entry as stored (a hint keeps its ** marks) and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const save = setup(['A **bold** hint.']);
    fireEvent.click(screen.getByRole('button', { name: 'Copy “A **bold** hint.”' }));
    expect(writeText).toHaveBeenCalledWith('A **bold** hint.');
    expect(await screen.findByText('Copied')).toBeVisible();
    expect(save).not.toHaveBeenCalled(); // copying changes nothing
    Reflect.deleteProperty(navigator, 'clipboard');
  });
});
