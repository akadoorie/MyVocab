import { useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * What the learner chose on the page, kept when the language is switched. The switch re-mounts the
 * page (LocaleProvider), which would start every choice over. The new page renders while the old one
 * is still there, so it finds the old one's values here; a page that is left takes them away, so
 * opening it again starts fresh.
 */
const values = new Map<string, unknown>();

/** Keeps `value` under `key` for as long as the component is on the page. */
export function useKeep(key: string, value: unknown): void {
  useLayoutEffect(() => {
    values.set(key, value);
    return () => {
      values.delete(key);
    };
  }, [key, value]);
}

/** The value kept by the page being replaced, or undefined. */
export const keptValue = <T>(key: string): T | undefined => values.get(key) as T | undefined;

/** `useState` whose value outlives a language switch. `key` is unique on the page. */
export function useKeptState<T>(
  key: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() =>
    values.has(key)
      ? (values.get(key) as T)
      : typeof initial === 'function'
        ? (initial as () => T)()
        : initial,
  );
  useKeep(key, value);
  return [value, setValue];
}
