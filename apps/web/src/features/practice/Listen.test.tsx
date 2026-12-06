import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickEnglishVoice } from '../../lib/speech';
import { fakeSpeech, voice } from '../../test/fake-speech';
import { makeCard } from '../../test/fixtures';
import { FlipCard } from './FlipCard';
import { listenText, ListenButton } from './Listen';

afterEach(() => vi.unstubAllGlobals());

const heToEn = makeCard(1, {
  front: { text: 'גבוה' },
  multipleMeanings: true,
  back: {
    kind: 'translation',
    meanings: [
      { translations: ['tall', 'high'], gloss: null },
      { translations: ['loud'], gloss: null },
    ],
    literal: [],
    literalSameAsTranslation: false,
  },
  direction: { langSource: 'he', langTarget: 'en', sourceDir: 'rtl', targetDir: 'ltr' },
});

describe('what the speaker reads (D-184)', () => {
  it('an English term, on both faces', () => {
    const card = makeCard(1);
    expect(listenText(card, 'front')).toBe('sample-1');
    expect(listenText(card, 'back')).toBe('sample-1');
  });

  it('an English answer on the back only: every translation in order', () => {
    expect(listenText(heToEn, 'front')).toBeNull();
    expect(listenText(heToEn, 'back')).toBe('tall, high, loud');
  });

  it('nothing in Hebrew only', () => {
    const heHe = makeCard(1, {
      back: {
        kind: 'gloss',
        meanings: [{ translations: [], gloss: 'הסבר' }],
        literal: [],
        literalSameAsTranslation: false,
      },
      direction: { langSource: 'he', langTarget: 'he', sourceDir: 'rtl', targetDir: 'rtl' },
    });
    expect(listenText(heHe, 'front')).toBeNull();
    expect(listenText(heHe, 'back')).toBeNull();
  });
});

describe('the voice', () => {
  it('American English first, then any English, else none', () => {
    expect(pickEnglishVoice([voice('en-GB'), voice('he-IL'), voice('en-US')])?.lang).toBe('en-US');
    expect(pickEnglishVoice([voice('he-IL'), voice('en_AU')])?.lang).toBe('en_AU');
    expect(pickEnglishVoice([voice('he-IL')])).toBeNull();
  });
});

describe('the speaker button', () => {
  it('no button without speech, or without an English voice', () => {
    const { container } = render(<ListenButton text="tall" />);
    expect(container).toBeEmptyDOMElement();
    fakeSpeech([voice('he-IL')]);
    const again = render(<ListenButton text="tall" />);
    expect(again.container).toBeEmptyDOMElement();
  });

  it('a tap reads at a natural pace, a tap while it reads repeats slower; the waves pulse meanwhile', () => {
    const { spoken, synth } = fakeSpeech();
    render(<ListenButton text="tall" />);
    const button = screen.getByRole('button', { name: 'Listen' });
    fireEvent.click(button);
    expect(spoken[0]).toMatchObject({ text: 'tall', rate: 1, lang: 'en-US' });
    expect(button).toHaveClass('is-speaking');
    fireEvent.click(button);
    expect(synth.cancel).toHaveBeenCalled();
    expect(spoken[1]).toMatchObject({ text: 'tall', rate: 0.6 });
    // The first reading, stopped for the second, doesn't end the pulse.
    act(() => spoken[0]!.onend?.());
    expect(button).toHaveClass('is-speaking');
    act(() => spoken[1]!.onend?.());
    expect(button).not.toHaveClass('is-speaking');
    fireEvent.click(button);
    expect(spoken[2]).toMatchObject({ rate: 1 }); // done: natural pace again
  });

  it('on the card: an English term has it on both faces; a Hebrew → English card on the back only', () => {
    fakeSpeech();
    const { rerender } = render(
      <FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} />,
    );
    expect(document.querySelectorAll('[data-listen]')).toHaveLength(2);
    rerender(<FlipCard card={heToEn} side="front" hintsShown={false} onFlip={vi.fn()} />);
    const buttons = document.querySelectorAll('[data-listen]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.closest('.flip-card__back')).not.toBeNull();
    rerender(
      <FlipCard card={makeCard(1)} side="front" hintsShown={false} onFlip={vi.fn()} decorative />,
    );
    expect(document.querySelectorAll('[data-listen]')).toHaveLength(0);
  });
});
