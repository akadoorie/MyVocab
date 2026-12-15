import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackLink, useBackFrom } from '../components/BackLink';
import { ToastProvider } from '../components/Toast';
import { Layout } from '../routes/Layout';
import { en } from '../strings.en';
import { he } from '../strings.he';
import { activateLocale, languageName, strings, topicName } from '../strings';
import { mockFetch } from '../test/render';
import { initLocale, LocaleProvider, localeFor, readSavedLocale } from './locale';

afterEach(() => vi.restoreAllMocks());

// Components, not elements: they read `strings` when they render.
const Page = () => <p>{strings.notFound.title}</p>;
const AdminPage = () => <p>admin: {strings.notFound.title}</p>;
function BackPage() {
  const back = useBackFrom();
  return back ? <BackLink text={strings.nav.backTo(back.label)} /> : <Page />;
}

function renderApp(path = '/') {
  const router = createMemoryRouter(
    [
      {
        path: '/',
        Component: Layout,
        children: [
          { index: true, Component: Page },
          { path: 'privacy', Component: Page },
          { path: 'licenses', Component: BackPage },
        ],
      },
      { path: '/admin', Component: AdminPage },
    ],
    { initialEntries: [path] },
  );
  initLocale(path);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <LocaleProvider router={router}>
          <RouterProvider router={router} />
        </LocaleProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}

describe('UI language (D-080)', () => {
  it('is Hebrew by default, right-to-left', async () => {
    mockFetch({}, null);
    expect(readSavedLocale()).toBe('he');
    renderApp();
    expect(await screen.findByText(he.notFound.title)).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('lang', 'he');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('link', { name: he.nav.privacy })).toBeInTheDocument();
  });

  it('switches to English from the Home header and remembers it', async () => {
    mockFetch({}, null);
    renderApp();
    // The switch shows the other language's short code; its name is the full name (D-083).
    const toEnglish = await screen.findByRole('button', { name: 'English' });
    expect(toEnglish).toHaveTextContent('En');
    expect(toEnglish).toHaveAttribute('lang', 'en');
    expect(toEnglish.closest('header')).not.toBeNull();
    fireEvent.click(toEnglish);
    expect(await screen.findByText(en.notFound.title)).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(window.localStorage.getItem('myvocab.locale')).toBe('en');
    expect(readSavedLocale()).toBe('en');
    // And back: the switch names Hebrew in Hebrew.
    const toHebrew = screen.getByRole('button', { name: 'עברית' });
    expect(toHebrew).toHaveTextContent('עב');
    fireEvent.click(toHebrew);
    expect(await screen.findByText(he.notFound.title)).toBeInTheDocument();
  });

  it('"Back to …" names the page in the language shown now, also after a switch (D-263)', async () => {
    mockFetch({}, null);
    renderApp();
    fireEvent.click(await screen.findByRole('link', { name: he.nav.licenses }));
    expect(
      await screen.findByRole('button', { name: he.nav.backTo(he.nav.home) }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(
      await screen.findByRole('button', { name: en.nav.backTo(en.nav.home) }),
    ).toBeInTheDocument();
  });

  it('shows the switch on every site page (D-236)', async () => {
    mockFetch({}, null);
    renderApp('/privacy');
    expect(await screen.findByText(he.notFound.title)).toBeInTheDocument();
    expect(screen.getByTestId('language-switch')).toBeInTheDocument();
  });

  it('keeps the admin area in English, and goes back to Hebrew when leaving it', async () => {
    mockFetch({}, null);
    expect(localeFor('/admin/items', 'he')).toBe('en');
    expect(localeFor('/administrator', 'he')).toBe('he');
    const router = renderApp('/admin');
    expect(await screen.findByText(`admin: ${en.notFound.title}`)).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    await router.navigate('/');
    expect(await screen.findByText(he.notFound.title)).toBeInTheDocument();
    await waitFor(() => expect(document.documentElement).toHaveAttribute('dir', 'rtl'));
  });

  it('follows a switch made in another tab, so a refresh never changes the language (D-167)', async () => {
    mockFetch({}, null);
    window.localStorage.removeItem('myvocab.locale');
    renderApp();
    expect(await screen.findByText(he.notFound.title)).toBeInTheDocument();
    // Another tab switched to English: the browser saves it and tells this tab.
    window.localStorage.setItem('myvocab.locale', 'en');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'myvocab.locale', newValue: 'en' }));
    });
    expect(await screen.findByText(en.notFound.title)).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    // Other keys are none of its business.
    window.localStorage.setItem('myvocab.locale', 'he');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'myvocab.other', newValue: 'x' }));
    });
    expect(screen.getByText(en.notFound.title)).toBeInTheDocument();
    window.localStorage.removeItem('myvocab.locale');
  });

  it('ignores a saved value that is not a language', () => {
    window.localStorage.setItem('myvocab.locale', 'fr');
    expect(readSavedLocale()).toBe('he');
  });
});

describe('Hebrew strings', () => {
  /** Every leaf, with functions called on sample arguments. */
  function leaves(value: unknown, path: string, out: [string, string][]) {
    if (typeof value === 'string') out.push([path, value]);
    else if (typeof value === 'function')
      out.push([path, String((value as (...a: unknown[]) => unknown)(1, 2, 3, 4))]);
    else if (value && typeof value === 'object')
      for (const [k, v] of Object.entries(value)) leaves(v, `${path}.${k}`, out);
  }

  it('has every English key, none empty', () => {
    const enLeaves: [string, string][] = [];
    const heLeaves: [string, string][] = [];
    leaves(en, '', enLeaves);
    leaves(he, '', heLeaves);
    expect(heLeaves.map(([p]) => p)).toEqual(enLeaves.map(([p]) => p));
    // Text around a link may be empty on one side, depending on the word order.
    const mayBeEmpty = new Set(['.practice.lockedTipBefore', '.practice.lockedTip']);
    for (const [path, text] of heLeaves)
      if (!mayBeEmpty.has(path)) expect(text.trim(), path).not.toBe('');
  });

  it('counts in Hebrew, with "one" spelled out', () => {
    expect(he.known.count(1)).toBe('מונח מוכר אחד');
    expect(he.known.count(3)).toBe('3 מונחים מוכרים');
    expect(he.saved.matching(1)).toBe('כרטיסיה תואמת אחת');
    expect(he.practice.roundBreak(2, 1)).toBe('סבב 2 · נשארה כרטיסיה אחת');
    expect(he.setup.dailyCap(4)).toContain('עוד 4 כרטיסיות');
  });

  it('names languages and topics in the UI language', () => {
    const topic = { name: 'Home', nameHe: 'בית' };
    expect(topicName(topic)).toBe('Home');
    expect(languageName({ code: 'he', name: 'Hebrew' })).toBe('Hebrew');
    activateLocale('he');
    expect(topicName(topic)).toBe('בית');
    expect(topicName({ name: 'Food', nameHe: null })).toBe('Food');
    expect(languageName({ code: 'he', name: 'Hebrew' })).toBe('עברית');
    expect(languageName({ code: 'fr', name: 'French' })).toBe('French');
    // One the UI has no word for: its own name in the Hebrew UI, the English one in English (D-279).
    expect(languageName({ code: 'ar', name: 'Arabic', nativeName: 'العربية' })).toBe('العربية');
    activateLocale('en');
    expect(languageName({ code: 'ar', name: 'Arabic', nativeName: 'العربية' })).toBe('Arabic');
  });

  it('a Hebrew direction label starts right-to-left and isolates each name, also a Latin one (D-279)', () => {
    const label = he.setup.directionTranslation('Español', 'עברית');
    expect(label).toBe('\u200F\u2068Español\u2069 ← \u2068עברית\u2069 (תרגום)');
    expect(he.known.directionOption('Español', 'עברית')).toBe(
      '\u200F\u2068Español\u2069 ← \u2068עברית\u2069',
    );
    expect(he.known.directionGloss('Español')).toBe(
      '\u200F\u2068Español\u2069 ← \u2068Español\u2069 (פירוש)',
    );
    // Read without the marks, the words are unchanged.
    expect(label.replace(/[\u200F\u2068\u2069]/g, '')).toBe('Español ← עברית (תרגום)');
  });
});
