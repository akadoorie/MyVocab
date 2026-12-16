import { LogoMark } from './Icons';

/**
 * The logo's box: as tall as the top bar's buttons (44 px, D-196); the mark and the gap follow the
 * name's size, so the logo keeps its proportions. On phones, as large as fits beside a guest's four
 * buttons, and the same for a learner, so signing in doesn't move it. The admin top bar uses the
 * same box, so the logo stays put going from the app to admin and back (D-286).
 */
export const LOGO_BOX =
  'flex h-11 items-center gap-[0.5em] text-[20px] leading-none font-bold tracking-tight min-[360px]:text-[16px] min-[375px]:text-[18px] min-[390px]:text-[20px] min-[412px]:text-[22.5px] min-[430px]:text-[25px] sm:text-[27.5px] rtl:flex-row-reverse';

/**
 * The mark and the name. With `play`, the name plays (D-146): "Flip" turns over like a card while
 * "Gloss" shines like lipgloss and sparkles; `playKey` replays it when it changes. The sparkles are
 * decorative.
 */
export function LogoContent({ play = false, playKey }: { play?: boolean; playKey?: string }) {
  return (
    <>
      <LogoMark className="h-[1.6em] w-[1.6em] shrink-0" />
      <span
        // Always "FlipGloss", left to right, also on Hebrew pages.
        dir="ltr"
        key={playKey}
        // The narrowest phones have room for the mark only.
        className={`logo-name max-[359px]:hidden ${play ? 'is-playing' : ''}`}
      >
        <span className="logo-flip">Flip</span>
        <span className="logo-gloss text-accent">
          Gloss
          <span className="logo-spark logo-spark--1" aria-hidden="true">
            ✦
          </span>
          <span className="logo-spark logo-spark--2" aria-hidden="true">
            ✦
          </span>
          <span className="logo-spark logo-spark--3" aria-hidden="true">
            ✦
          </span>
        </span>
      </span>
    </>
  );
}
