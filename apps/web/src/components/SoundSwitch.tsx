import { useSoundSetting } from '../lib/sound';
import { strings } from '../strings';
import { SoundOffIcon, SoundOnIcon } from './Icons';

/**
 * Sound on/off (the applause, the knock and the button sounds, D-207), beside the language switch in the top bar, in the practice
 * header, on the round break and on the summary. A speaker with one wave when on, a red
 * diagonal line across it when off (D-185), no words beside it;
 * the tooltip says which.
 */
export function SoundSwitch({ className = 'rounded-[10px]' }: { className?: string }) {
  const [on, setOn] = useSoundSetting();
  const state = on ? strings.summary.soundOn : strings.summary.soundOff;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={strings.nav.sound}
      title={state}
      onClick={() => setOn(!on)}
      data-testid="sound-switch"
      // Switched on: a short chime as a preview; switched off: silence (D-207).
      data-sound="soundOn"
      className={`flex min-h-11 min-w-11 shrink-0 items-center justify-center border border-border text-muted hover:border-accent hover:text-text ${className}`}
    >
      {on ? <SoundOnIcon /> : <SoundOffIcon />}
    </button>
  );
}
