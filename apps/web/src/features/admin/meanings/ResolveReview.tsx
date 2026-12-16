import { adminStrings as s } from '../../../strings-admin';
import type { ReadyCard } from '@myvocab/core';
import { backLine, backParts, type CardChange, type ChangeLine } from './resolve-draft';

const s2 = s.meanings;

/**
 * What Save does on the Resolve page (D-288), in words, and the cards learners see that change,
 * before and after: beside the meanings on wide screens, before Save on a phone.
 */
export function ResolveReview({ lines, cards }: { lines: ChangeLine[]; cards: CardChange[] }) {
  const unplayable = cards.filter((c) => c.before && !c.after).length;
  return (
    <div data-testid="resolve-review" className="flex flex-col gap-3 text-sm">
      <section aria-labelledby="resolve-what">
        <h2 id="resolve-what" className="mb-1 font-semibold">
          {s2.reviewTitle}
        </h2>
        <ul className="flex list-disc flex-col gap-0.5 ps-5">
          {lines.map((l, i) => (
            <li key={i} className={l.danger ? 'text-dontknow' : ''}>
              {l.text}
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="resolve-cards">
        <h2 id="resolve-cards" className="mb-1 font-semibold">
          {s2.cardsTitle}
        </h2>
        {cards.length === 0 ? (
          <p className="text-muted">{s2.noCards}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {cards.map((c) => {
              const before = backLine(c.before);
              const after = backLine(c.after);
              return (
                <li key={`${c.termId}-${c.target}`}>
                  <bdi lang={c.lang} className="font-semibold">
                    {c.text}
                  </bdi>{' '}
                  <span className="text-muted">
                    {c.lang} → {c.target}
                  </span>
                  <br />
                  {before === after ? (
                    <span className="text-muted">{s2.hintsChange}</span>
                  ) : (
                    <>
                      <del className="text-muted">
                        <Back card={c.before} lang={c.target} />
                      </del>{' '}
                      →{' '}
                      <ins className={`no-underline ${c.after ? '' : 'text-dontknow'}`}>
                        <Back card={c.after} lang={c.target} />
                      </ins>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {unplayable > 0 && <p className="mt-1.5 text-dontknow">{s2.stopsPlayable(unplayable)}</p>}
      </section>
    </div>
  );
}

/** A card's back: each meaning's translations in a box of their own direction, numbered outside. */
function Back({ card, lang }: { card: ReadyCard | null; lang: string }) {
  if (!card) return <>{s2.notPlayable}</>;
  const parts = backParts(card);
  return (
    <span dir="ltr">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && '  '}
          {parts.length > 1 && `${i + 1}. `}
          <bdi lang={lang}>{p}</bdi>
        </span>
      ))}
    </span>
  );
}
