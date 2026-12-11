import type { ReactNode } from 'react';
import { strings } from '../strings';
import { en } from '../strings.en';
import { he } from '../strings.he';
import { SameHeight } from './SameHeight';

/** Each language with its direction, for the invisible copies that keep the size (D-201). */
export const LANGUAGES = [
  { lang: 'en', dir: 'ltr', s: en },
  { lang: 'he', dir: 'rtl', s: he },
] as const;

/**
 * A text in the UI language that takes the height of its longest language, so what comes after it
 * stays put when the language changes (D-201). `of` picks the text, or draws it, from the strings.
 */
export function SameText({ of }: { of: (s: typeof strings) => ReactNode }) {
  return (
    <SameHeight
      as="span"
      shown={of(strings)}
      others={LANGUAGES.filter(({ lang }) => lang !== strings.locale.lang).map(
        ({ lang, dir, s }) => ({ lang, dir, node: of(s) }),
      )}
    />
  );
}
