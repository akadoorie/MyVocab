import { describe, expect, it } from 'vitest';
import { emphasizeHint, findTerm } from './hint-term';

/** The bold parts of a hint, for short checks. */
const bold = (hint: string, term: string) =>
  emphasizeHint(hint, term)
    .filter((p) => p.bold)
    .map((p) => p.text);

describe('the term bolded in its hints (D-175)', () => {
  it('finds the term as whole words, ignoring case', () => {
    expect(bold('Once in a blue moon we eat out.', 'once in a blue moon')).toEqual([
      'Once in a blue moon',
    ]);
    expect(bold('We go there once in a blue moon.', 'Once in a blue moon')).toEqual([
      'once in a blue moon',
    ]);
  });

  it('keeps the text around the term in order', () => {
    expect(emphasizeHint('We eat out once in a blue moon.', 'once in a blue moon')).toEqual([
      { text: 'We eat out ', bold: false },
      { text: 'once in a blue moon', bold: true },
      { text: '.', bold: false },
    ]);
  });

  it('bolds every place the term appears', () => {
    expect(bold('A cat is a cat.', 'cat')).toEqual(['cat', 'cat']);
  });

  it('does not match part of a word', () => {
    expect(bold('The category is wide.', 'cat')).toEqual([]);
    expect(bold('Concatenate them.', 'cat')).toEqual([]);
  });

  it('accepts English endings', () => {
    expect(bold('It costs an arm and a leg.', 'cost an arm and a leg')).toEqual([
      'costs an arm and a leg',
    ]);
    expect(bold('She was pushing the envelope.', 'push the envelope')).toEqual([
      'pushing the envelope',
    ]);
    expect(bold('He worried a lot.', 'worry')).toEqual(['worried']);
    expect(bold('Too many worries.', 'worry')).toEqual(['worries']);
    expect(bold('They are making ends meet.', 'make ends meet')).toEqual(['making ends meet']);
    expect(bold('We stopped short.', 'stop short')).toEqual(['stopped short']);
    expect(bold("The dog's bone.", 'dog')).toEqual(["dog's"]);
  });

  it('lets a placeholder match any one word', () => {
    expect(bold('He pulled my leg again.', "pull someone's leg")).toEqual(['pulled my leg']);
    expect(bold('Don’t pull his leg.', "pull someone's leg")).toEqual(['pull his leg']);
    expect(bold('She lost her temper.', "lose one's temper")).toEqual([]); // lost: irregular
    expect(bold('Do not lose your temper.', "lose one's temper")).toEqual(['lose your temper']);
  });

  it('never matches a term of placeholders only', () => {
    expect(findTerm('Someone came.', 'someone')).toEqual([]);
  });

  it('accepts Hebrew prefixes on the first word', () => {
    expect(bold('ובמילים אחרות, זה עובד.', 'במילים אחרות')).toEqual(['ובמילים אחרות']);
    expect(bold('אמר זאת במילים אחרות.', 'מילים אחרות')).toEqual(['במילים אחרות']);
    expect(bold('וכשהבית נבנה', 'בית')).toEqual(['וכשהבית']);
    expect(bold('הוא עשה זאת ביד רמה.', 'יד רמה')).toEqual(['ביד רמה']);
  });

  it('accepts no Hebrew prefix that is not a prefix letter', () => {
    expect(bold('תבית', 'בית')).toEqual([]);
  });

  it('ignores Hebrew vowel marks and final-letter forms', () => {
    expect(bold('שָׁלוֹם לכולם', 'שלום')).toEqual(['שָׁלוֹם']);
    expect(bold('שלומכם טוב', 'שלום')).toEqual([]);
  });

  it('leaves a hint plain when the term is not in it', () => {
    expect(emphasizeHint('He went home.', 'go home')).toEqual([
      { text: 'He went home.', bold: false },
    ]);
  });

  it('uses the hint’s own marks when it has any (D-143)', () => {
    expect(bold('I **rarely** see once in a blue moon.', 'once in a blue moon')).toEqual([
      'rarely',
    ]);
  });
});
