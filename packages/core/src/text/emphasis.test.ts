import { describe, expect, it } from 'vitest';
import { emphasisIssue, parseEmphasis } from './emphasis';

describe('bold words in hints (D-143)', () => {
  it('splits a text into plain and bold parts', () => {
    expect(parseEmphasis('plain text')).toEqual([{ text: 'plain text', bold: false }]);
    expect(parseEmphasis('I see him **once in a blue moon**.')).toEqual([
      { text: 'I see him ', bold: false },
      { text: 'once in a blue moon', bold: true },
      { text: '.', bold: false },
    ]);
    expect(parseEmphasis('**a** and **b**')).toEqual([
      { text: 'a', bold: true },
      { text: ' and ', bold: false },
      { text: 'b', bold: true },
    ]);
    expect(parseEmphasis('**מילה** במשפט')).toEqual([
      { text: 'מילה', bold: true },
      { text: ' במשפט', bold: false },
    ]);
  });

  it('shows unpaired marks as typed', () => {
    expect(parseEmphasis('a ** b')).toEqual([{ text: 'a ** b', bold: false }]);
  });

  it('accepts pairs around some text, refuses an odd count or an empty pair', () => {
    expect(emphasisIssue('plain')).toBeNull();
    expect(emphasisIssue('**a** b **c**')).toBeNull();
    expect(emphasisIssue('**word')).toMatch(/pairs/);
    expect(emphasisIssue('a ** b')).toMatch(/pairs/);
    expect(emphasisIssue('a **** b')).toMatch(/pairs/);
    expect(emphasisIssue('a ** ** b')).toMatch(/pairs/);
  });
});
