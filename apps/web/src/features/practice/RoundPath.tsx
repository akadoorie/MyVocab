import { useEffect, useRef, useState, type RefObject } from 'react';
import { strings } from '../../strings';
import { awakeSound } from './GlassKnock';
import { silenceCues } from '../../lib/cues';

/**
 * The round path on the break between rounds (D-177): a dot for the round before, the round just
 * finished and the next one. When the break first appears, the finished round's dot gets its check
 * with a pop and a small burst of stars, the line grows to the next round, and that dot pulses.
 * After Back (or a refresh) it is simply there. With "reduce motion", no movement; the sound still
 * plays if on, as the knock's and the applause do.
 */

/** A short pause first, so the break is drawn before it starts. */
export const ROUND_PATH_DELAY_MS = 250;
/** From the pop: the line starts growing, then the next dot pulses. */
export const ROUND_PATH_LINE_MS = 370;
export const ROUND_PATH_NEXT_MS = 850;

const SPARKLE_COLORS = ['#b9a6ff', '#facc15', '#22c55e', '#38bdf8', '#f43f5e', '#ffffff'];
const SPARKLE_MS = 1150;

type Step = 'waiting' | 'popped' | 'line' | 'next';

function motionAllowed(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
}

/** A pop with a light twinkle, then a short rising note: Web Audio, no file. Returns a stop. */
function playRoundSound(context: AudioContext): () => void {
  const out = context.createGain();
  out.connect(context.destination);
  const now = context.currentTime + 0.02;
  const tone = (freq: number, at: number, dur: number, vol: number, type: OscillatorType) => {
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + at);
    gain.gain.setValueAtTime(0.0001, now + at);
    gain.gain.exponentialRampToValueAtTime(vol, now + at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + dur);
    osc.connect(gain).connect(out);
    osc.start(now + at);
    osc.stop(now + at + dur + 0.05);
  };
  tone(330, 0, 0.12, 0.25, 'triangle');
  tone(1568, 0.03, 0.45, 0.08, 'sine');
  tone(2093, 0.12, 0.5, 0.06, 'sine');
  tone(660, 0.45, 0.25, 0.1, 'sine');
  tone(880, 0.63, 0.4, 0.1, 'sine');
  return () => out.disconnect();
}

/** Small stars burst out of `from` and fade, over the whole screen and click-through. */
function Sparkles({ from }: { from: RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext?.('2d');
    const origin = from.current?.getBoundingClientRect();
    if (!canvas || !ctx || !origin) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    const cx = origin.left + origin.width / 2;
    const cy = origin.top + origin.height / 2;
    const count = 16;
    const stars = Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.25;
      const speed = (3.2 + Math.random() * 2.6) * 0.75;
      return {
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        r: (4 + Math.random() * 5) * 0.75,
        turn: Math.random() * 6,
        color: SPARKLE_COLORS[i % SPARKLE_COLORS.length]!,
      };
    });
    const drawStar = (x: number, y: number, r: number, turn: number) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = turn + (i * Math.PI) / 4;
        const rr = i % 2 ? r * 0.38 : r;
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    };
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = now - start;
      const p = t / SPARKLE_MS;
      ctx.clearRect(0, 0, width, height);
      ctx.globalAlpha = Math.max(0, 1 - p * p);
      for (const s of stars) {
        s.vx *= 0.94;
        s.vy = s.vy * 0.94 + 0.05;
        s.x += s.vx;
        s.y += s.vy;
        s.turn += 0.08;
        ctx.fillStyle = s.color;
        drawStar(s.x, s.y, s.r * (1 - p * 0.5), s.turn);
      }
      if (t < SPARKLE_MS) frame = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, width, height);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [from]);
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-testid="round-sparkles"
      className="pointer-events-none fixed inset-0 z-40 h-full w-full"
    />
  );
}

export function RoundPath({
  round,
  animate,
  onAnimated,
}: {
  /** The round just finished. */
  round: number;
  /** First time on this break: play it. Later visits (after Back, a refresh) don't. */
  animate: boolean;
  onAnimated: () => void;
}) {
  const [first] = useState(animate);
  const [motion] = useState(motionAllowed);
  const [step, setStep] = useState<Step>(first && motion ? 'waiting' : 'next');
  const finishedDot = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!first) return;
    onAnimated();
    let stopSound = () => undefined as void;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    at(ROUND_PATH_DELAY_MS, () => {
      const context = awakeSound();
      if (context) {
        try {
          silenceCues(); // the round's sound takes the place of the answer's (D-207)
          stopSound = playRoundSound(context);
        } catch {
          // No sound where the browser refuses: the path is still seen.
        }
      }
      if (!motion) return;
      setStep('popped');
      at(ROUND_PATH_LINE_MS, () => setStep('line'));
      at(ROUND_PATH_NEXT_MS, () => setStep('next'));
    });
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      stopSound();
    };
    // Runs once, when the break appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const done = step !== 'waiting';
  const lineDone = step === 'line' || step === 'next';
  // The round before (when there is one), the one just finished, and the next.
  const rounds = round > 1 ? [round - 1, round, round + 1] : [round, round + 1];
  return (
    // Laid out as in English in every language, like the buttons (D-088, D-130). Decorative: the
    // heading says the round.
    <div dir="ltr" aria-hidden="true" data-testid="round-path" className="round-path">
      {rounds.map((r, i) => {
        const isFinished = r === round;
        const isNext = r === round + 1;
        const checked = r < round || (isFinished && done);
        const cls = [
          'round-path__dot',
          checked && 'round-path__dot--done',
          isFinished && step === 'popped' && 'round-path__dot--pop',
          isNext && step === 'next' && 'round-path__dot--next',
          isNext && step === 'next' && first && motion && 'round-path__dot--pulse',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <div key={r} className="round-path__stop">
            {i > 0 && (
              <span
                className={`round-path__line ${
                  isNext ? (lineDone ? 'round-path__line--done' : '') : 'round-path__line--done'
                } ${isNext && step === 'line' ? 'round-path__line--grow' : ''}`}
              >
                <i />
              </span>
            )}
            <span className="round-path__point">
              <span
                ref={isFinished ? finishedDot : undefined}
                className={cls}
                data-state={checked ? 'done' : isNext && step === 'next' ? 'next' : 'open'}
              />
              <span className="round-path__label">{strings.practice.roundDot(r)}</span>
            </span>
          </div>
        );
      })}
      {first && motion && done && <Sparkles from={finishedDot} />}
    </div>
  );
}
