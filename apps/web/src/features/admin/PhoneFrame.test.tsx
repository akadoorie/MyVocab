import { describe, expect, it } from 'vitest';
import { sheetText } from './PhoneFrame';

const withSheet = (node: Element, sheet: unknown) => {
  Object.defineProperty(node, 'sheet', { value: sheet });
  return node;
};

describe('sheetText', () => {
  it('gives a loaded stylesheet as its text, so the frame fetches nothing', () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/assets/index-old.css';
    withSheet(link, {
      cssRules: [{ cssText: '.a { color: red; }' }, { cssText: '.b { color: blue; }' }],
    });
    expect(sheetText(link)).toBe('.a { color: red; }\n.b { color: blue; }');
  });

  it('keeps a media attribute as an @media block', () => {
    const link = document.createElement('link');
    link.media = 'print';
    withSheet(link, { cssRules: [{ cssText: '.a { color: red; }' }] });
    expect(sheetText(link)).toBe('@media print {\n.a { color: red; }\n}');
  });

  it('gives null for one whose rules cannot be read (another site), or not loaded yet', () => {
    const foreign = withSheet(document.createElement('link'), {
      get cssRules() {
        throw new DOMException('cross-origin', 'SecurityError');
      },
    });
    expect(sheetText(foreign)).toBeNull();
    expect(sheetText(withSheet(document.createElement('link'), null))).toBeNull();
  });
});
