import { useSyncExternalStore } from 'react';
import { readJson, writeJson } from './storage';

/**
 * Sound on/off for this device (on by default): the applause on the summary, the knock on the
 * glass and the button sounds (D-207) read it. One shared value, so every sound switch on screen (Home, the practice header, the
 * round break, the summary) shows the same state.
 */
const SOUND_KEY = 'myvocab.sound.v1';
const listeners = new Set<() => void>();

export function isSoundOn(): boolean {
  return readJson('local', SOUND_KEY, (v): v is boolean => typeof v === 'boolean') ?? true;
}

export function setSoundOn(on: boolean): void {
  writeJson('local', SOUND_KEY, on);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The shared sound setting, with a setter that updates every switch at once. */
export function useSoundSetting(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, isSoundOn, () => true);
  return [on, setSoundOn];
}
