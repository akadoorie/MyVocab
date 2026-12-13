import { describe, expect, it } from 'vitest';
import { cleanText, hasVowels, lettersKey, normalize } from './normalize';

describe('cleanText', () => {
  it('trims and collapses internal whitespace', () => {
    expect(cleanText('  A   needle \t in\n a haystack ')).toBe('A needle in a haystack');
  });

  it('applies Unicode NFC', () => {
    const decomposed = 'é'; // e + combining acute
    expect(cleanText(decomposed)).toBe('é');
  });

  it('keeps case and punctuation (it is the display form)', () => {
    expect(cleanText('Hello, World!')).toBe('Hello, World!');
  });
});

describe('normalize', () => {
  it('lowercases and strips leading/trailing punctuation', () => {
    expect(normalize('  "Swift!" ')).toBe('swift');
    expect(normalize('...A needle in a haystack?')).toBe('a needle in a haystack');
  });

  it('keeps internal punctuation', () => {
    expect(normalize("Don't")).toBe("don't");
  });

  // Made-up letters only (synthetic content).
  it('keeps Hebrew vowel marks: the same letters with other vowels are another term (D-269)', () => {
    expect(normalize('קֶלֶמ')).not.toBe(normalize('קַלָּמ'));
    expect(normalize('קֶלֶמ')).not.toBe(normalize('קלמ'));
    expect(normalize('קֶלֶמ')).toBe('קֶלֶמ');
    // The shin and sin dots count too.
    expect(normalize('שׁקמ')).not.toBe(normalize('שׂקמ'));
  });

  it('ignores the order the marks were typed in', () => {
    // Dagesh before the vowel, and after it: NFC puts them in one order.
    expect(normalize('ק\u05BC\u05B8למ')).toBe(normalize('ק\u05B8\u05BCלמ'));
  });

  it('removes the Hebrew marks that never change a word: cantillation, meteg, maqaf', () => {
    expect(normalize('קֶ\u0591לֶמ')).toBe(normalize('קֶלֶמ'));
    expect(normalize('קֶ\u05BDלֶמ')).toBe(normalize('קֶלֶמ'));
  });

  it('keeps Arabic harakat but removes the tatweel and Quranic marks (D-027, D-269)', () => {
    expect(normalize('كَتَبَ')).not.toBe(normalize('كتب'));
    expect(normalize('كـــتب')).toBe('كتب');
    expect(normalize('كتب\u06D6')).toBe('كتب');
    expect(normalize('كتب')).not.toBe(normalize('كلب'));
  });

  it('treats NFC and NFD forms as equal', () => {
    expect(normalize('Café')).toBe(normalize('Café'));
  });

  it('returns an empty string for punctuation-only input', () => {
    expect(normalize(' ?! ')).toBe('');
  });
});

describe('lettersKey and hasVowels (D-269)', () => {
  it('drops every vowel mark, so the same letters match whatever their vowels', () => {
    expect(lettersKey('קֶלֶמ')).toBe('קלמ');
    expect(lettersKey('קַלָּמ')).toBe('קלמ');
    expect(lettersKey('مُدَرِّسٌ')).toBe(lettersKey('مدرس'));
    expect(lettersKey('  "Swift!" ')).toBe('swift');
  });

  it('says whether a text has vowel marks; partial vowels count, cantillation does not', () => {
    expect(hasVowels('קלמ')).toBe(false);
    expect(hasVowels('קֶלמ')).toBe(true);
    expect(hasVowels('ק\u0591למ')).toBe(false);
    expect(hasVowels('كَتب')).toBe(true);
    expect(hasVowels('sample')).toBe(false);
  });
});
