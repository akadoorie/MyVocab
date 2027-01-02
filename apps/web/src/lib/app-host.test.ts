import { describe, expect, it } from 'vitest';
import { appHostRedirect } from './app-host';

const APP = 'https://app.example.com';

describe('appHostRedirect', () => {
  it('sends a workers.dev page on to the same page at APP_URL', () => {
    const here = new URL('https://myvocab.someone.workers.dev/he/practice?x=1#top');
    expect(appHostRedirect(here, APP)).toBe('https://app.example.com/he/practice?x=1#top');
  });

  it('stays on APP_URL, local servers and other hosts', () => {
    expect(appHostRedirect(new URL('https://app.example.com/known'), APP)).toBeNull();
    expect(appHostRedirect(new URL('http://localhost:8798/'), APP)).toBeNull();
    expect(appHostRedirect(new URL('https://other.example.org/'), APP)).toBeNull();
  });

  it('stays when APP_URL is itself the workers.dev address, or unknown', () => {
    const here = new URL('https://myvocab.someone.workers.dev/');
    expect(appHostRedirect(here, 'https://myvocab.someone.workers.dev')).toBeNull();
    expect(appHostRedirect(here, undefined)).toBeNull();
  });
});
