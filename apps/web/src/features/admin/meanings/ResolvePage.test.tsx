import type { MeaningGroupSave, SessionUser } from '@myvocab/contracts';
import { EMPTY_CARD_LABELS } from '@myvocab/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directionsOf } from '../../../test/fixtures';
import { mockFetch, renderRoutes, TEST_USER } from '../../../test/render';
import { group, H2, MB, MC, T1 } from '../../../test/resolve-group';
import { AdminApp } from '../AdminApp';

const ADMIN: SessionUser = { ...TEST_USER, role: 'admin' };
const language = (code: string, name: string, dir: string, sortOrder: number) => ({
  code,
  name,
  nativeName: name,
  nameHe: name,
  dir,
  script: code === 'he' ? 'Hebr' : 'Latn',
  isActive: true,
  labels: EMPTY_CARD_LABELS,
  sortOrder,
});

function open(onSave?: (body: MeaningGroupSave) => Response) {
  const saves: MeaningGroupSave[] = [];
  mockFetch(
    {
      'GET /api/admin/languages': () =>
        Response.json({
          languages: [language('en', 'English', 'ltr', 0), language('he', 'Hebrew', 'rtl', 1)],
          directions: directionsOf(['en', 'he']),
        }),
      'GET /api/admin/topics/names': () => Response.json({ topics: [] }),
      [`GET /api/admin/meanings/around/${T1}`]: () => Response.json(group()),
      [`PUT /api/admin/meanings/around/${T1}`]: (init) => {
        const body = JSON.parse(String(init?.body)) as MeaningGroupSave;
        saves.push(body);
        return onSave?.(body) ?? Response.json(group());
      },
    },
    ADMIN,
  );
  renderRoutes([{ path: '/admin/*', element: <AdminApp /> }], [`/admin/meanings/around/${T1}`]);
  return { saves };
}

const column = (letter: string) => within(screen.getByTestId(`meaning-${letter}`));
const loaded = () =>
  screen.findByRole('heading', { level: 1, name: /^Meanings around “.sample-a.”$/ });
const unsaved = () => screen.getByTestId('unsaved-count').textContent;
const sheet = () => within(screen.getByRole('dialog'));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Resolve page (D-288)', () => {
  it('shows the meanings side by side, with their glosses, terms and hints, and the notes', async () => {
    open();
    await loaded();
    expect(column('A').getByRole('textbox', { name: 'Gloss · English' })).toHaveValue(
      'First sense',
    );
    expect(column('B').getByRole('textbox', { name: 'Gloss · Hebrew' })).toHaveValue('בד דוגמה');
    expect(column('C').getByRole('button', { name: /רמז-ב/ })).toBeInTheDocument();
    const notes = within(screen.getByTestId('resolve-notes'));
    expect(notes.getByText(/B and C may be the same/)).toBeInTheDocument();
    expect(notes.getByRole('button', { name: 'Merge C into B…' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Meanings' })).toHaveAttribute('aria-current', 'page');
  });

  it('moves a term with its hints, says what Save does, and sends it', async () => {
    const { saves } = open();
    await loaded();
    fireEvent.click(column('C').getByRole('button', { name: /מילה-ב/ }));
    expect(sheet().getByText('Its hint here moves with it.')).toBeInTheDocument();
    fireEvent.click(sheet().getByRole('button', { name: /Move to another meaning/ }));
    fireEvent.click(sheet().getByRole('button', { name: /^B/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(column('B').getByRole('button', { name: /מילה-ב/ })).toBeInTheDocument();
    expect(column('C').queryByRole('button', { name: /מילה-ב/ })).toBeNull();
    expect(unsaved()).toBe('1 unsaved change');
    const review = within(screen.getByTestId('resolve-review'));
    expect(review.getByText('“⁨מילה-ב⁩” moved from C to B.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Meanings saved');
    expect(saves).toHaveLength(1);
    const b = saves[0]!.meanings.find((m) => m.meaningId === MB)!;
    expect(b.terms.at(-1)).toEqual({ termId: H2, hints: ['רמז-ב'], otherSynonyms: [] });
    expect(saves[0]!.meanings.find((m) => m.meaningId === MC)!.terms).toHaveLength(1);
  });

  it('a merge asks which gloss stays where both have one, and can be taken back', async () => {
    const { saves } = open();
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Merge C into B…' }));
    const ask = within(screen.getByRole('dialog', { name: 'Merge C into B?' }));
    fireEvent.click(ask.getByRole('radio', { name: /פירוש הדוגמה/ }));
    fireEvent.click(ask.getByRole('button', { name: 'Merge' }));
    expect(column('C').getByText('Merged into B')).toBeInTheDocument();
    expect(column('B').getByRole('textbox', { name: 'Gloss · Hebrew' })).toHaveValue(
      'פירוש הדוגמה',
    );
    expect(screen.getByText('C merged into B; C is deleted.')).toBeInTheDocument();

    fireEvent.click(column('C').getByRole('button', { name: 'Take the merge back' }));
    expect(column('B').getByRole('textbox', { name: 'Gloss · Hebrew' })).toHaveValue('בד דוגמה');
    expect(unsaved()).toBe('');
    expect(saves).toHaveLength(0);
  });

  it('taking a term off says what it deletes; the cards that change are shown', async () => {
    open();
    await loaded();
    fireEvent.click(column('A').getByRole('button', { name: /מילה-א/ }));
    fireEvent.click(sheet().getByRole('button', { name: /Take off this meaning/ }));
    const review = within(screen.getByTestId('resolve-review'));
    expect(review.getByText('“⁨מילה-א⁩” taken off A.')).toBeInTheDocument();
    // sample-a's card into Hebrew loses a translation; מילה-א's into English, one too.
    const card = (direction: string) => review.getByText(direction).closest('li')!;
    expect(card('en → he')).toHaveTextContent(/^sample-a en → he1\. מילה-א\s+2\. מילה-ב → מילה-ב$/);
    expect(card('he → en')).toHaveTextContent(
      /^מילה-א he → en1\. sample-a\s+2\. sample-b → sample-b$/,
    );
  });

  it('a hint moves to the same term on another meaning', async () => {
    const { saves } = open();
    await loaded();
    fireEvent.click(column('C').getByRole('button', { name: 'Nothing to bold.' }));
    fireEvent.click(sheet().getByRole('button', { name: /^A/ }));
    expect(column('A').getByRole('button', { name: 'Nothing to bold.' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.meanings[0]!.terms[0]!.hints).toEqual([
      'A sample-a here.',
      'Nothing to bold.',
    ]);
  });

  it('someone else changed them: nothing is lost, and the saved version can be loaded', async () => {
    open(() =>
      Response.json(
        { error: { code: 'CONFLICT', message: 'Changed by someone else.' } },
        { status: 409 },
      ),
    );
    await loaded();
    fireEvent.click(column('B').getByRole('button', { name: /מילה-א/ }));
    fireEvent.click(sheet().getByRole('button', { name: /Take off this meaning/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('changed elsewhere');
    expect(unsaved()).toBe('1 unsaved change');
    fireEvent.click(within(alert).getByRole('button', { name: 'Load the saved version' }));
    await waitFor(() => expect(unsaved()).toBe(''));
    expect(column('B').getByRole('button', { name: /מילה-א/ })).toBeInTheDocument();
  });
});
