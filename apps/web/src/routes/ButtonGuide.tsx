import { LockIcon } from '../components/Icons';
import { startGoogleSignIn } from '../lib/session';
import { strings } from '../strings';

/**
 * "Buttons" under "How it works" (D-030): a small copy of each answer button as it looks in a
 * practice, with its caption (D-058), and what it does. Guests see the green one locked, as in a practice (D-042).
 */
export function ButtonGuide({ isGuest, headingId }: { isGuest: boolean; headingId: string }) {
  const g = strings.landing.buttonGuide;
  /** U+200F RIGHT-TO-LEFT MARK on right-to-left pages; nothing otherwise. */
  const mark = strings.locale.dir === 'rtl' ? '\u200f' : '';
  const rows = [
    {
      kind: 'know',
      label: strings.practice.know,
      caption: strings.practice.knowCaption,
      text: isGuest ? g.knowGuest : g.know,
      locked: isGuest,
    },
    {
      kind: 'again',
      label: strings.practice.know,
      caption: strings.practice.againCaption,
      text: g.again,
      locked: false,
    },
    {
      kind: 'dontknow',
      label: strings.practice.dontKnow,
      caption: strings.practice.dontKnowCaption,
      text: g.dontKnow,
      locked: false,
    },
  ] as const;
  return (
    <section aria-labelledby={headingId} className="mt-6">
      <h3 id={headingId} className="mb-3 font-semibold text-[#ffc56b]">
        {strings.landing.buttonsTitle}
      </h3>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.kind} className="flex items-start gap-4">
            {/* A small copy of the practice's pill, with its caption under it (D-058). The lock
                sits beside the darkened button, not in it, so it stays bright. */}
            <span aria-hidden="true" className="flex w-36 shrink-0 flex-col items-center">
              <span className="relative inline-flex">
                <span className={`mini-btn mini-btn--${row.kind} ${row.locked ? 'is-locked' : ''}`}>
                  {row.label}
                </span>
                {row.locked && (
                  <span className="lock-badge mini-btn__lock">
                    <LockIcon />
                  </span>
                )}
              </span>
              <span className="mini-btn__caption">{row.caption}</span>
            </span>
            <span className={`text-sm ${row.locked ? 'text-muted' : ''}`}>
              {/* The button's name for screen readers (the mini button is hidden from them). */}
              <span className="sr-only">{row.label}: </span>
              {row.text}
              {row.locked && (
                <>
                  {' '}
                  {/* One unit that wraps as a whole, so "(" never stays behind on the line
                      above. A button counts as neutral for the text direction, so in Hebrew the
                      brackets get a right-to-left mark inside them to mirror properly (D-080). */}
                  <span className="whitespace-nowrap">
                    {`(${mark}`}
                    {/* The whole "Sign-in to enable" is the link (D-071). */}
                    <button
                      type="button"
                      onClick={startGoogleSignIn}
                      className="font-semibold text-accent underline underline-offset-2 hover:text-text"
                    >
                      {strings.nav.signInLink} {g.toEnable}
                    </button>
                    {`${mark})`}
                  </span>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
