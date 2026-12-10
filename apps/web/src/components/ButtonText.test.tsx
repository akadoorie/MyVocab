import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { en } from '../strings.en';
import { he } from '../strings.he';
import { ButtonText } from './ButtonText';

describe('ButtonText: small buttons inside a text (D-239)', () => {
  it("shows each button with its own label and colour, as text that can't be pressed", () => {
    render(
      <p data-testid="t">
        <ButtonText text="Press {start}, then {know}, {again} or {dontKnow}." />
      </p>,
    );
    expect(screen.getByTestId('t')).toHaveTextContent(
      'Press Start, then I know, Never show again, I know or I don’t know.',
    );
    expect(screen.getByText('Start')).toHaveClass('text-btn--start');
    expect(screen.getByText('I don’t know')).toHaveClass('text-btn--dontknow');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['en', en, 'I know'],
    ['he', he, 'ידעתי'],
  ] as const)('%s: the texts that name a button show it', (_lang, s, know) => {
    const { container } = render(
      <>
        <ButtonText s={s} text={s.landing.steps[0]} />
        <ButtonText s={s} text={s.known.emptyBody} />
        {s.practice.shortcuts.map(([key, action]) => (
          <ButtonText key={key} s={s} text={action} />
        ))}
      </>,
    );
    const shown = [...container.querySelectorAll('.text-btn')].map(
      (b) => b.firstChild?.textContent,
    );
    expect(shown).toEqual([s.setup.start, know, know, know, s.practice.dontKnow]);
    expect(container.textContent).not.toMatch(/[{}]/);
  });
});
