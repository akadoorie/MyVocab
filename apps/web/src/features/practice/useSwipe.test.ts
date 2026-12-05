import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSwipe, type SwipeOptions } from './useSwipe';

/** A touch drag across `el`, as pointer events (jsdom has no PointerEvent: plain events with its fields). */
function drag(el: HTMLElement, dx: number, end: 'pointerup' | 'pointercancel' = 'pointerup') {
  const fire = (type: string, x: number) =>
    el.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), {
        pointerType: 'touch',
        pointerId: 1,
        clientX: 200 + x,
        clientY: 300,
      }),
    );
  fire('pointerdown', 0);
  for (let i = 1; i <= 5; i++) fire('pointermove', (dx * i) / 5);
  fire(end, dx);
}

function setup(over: Partial<SwipeOptions> = {}) {
  const options: SwipeOptions = {
    canLeft: false,
    canRight: true,
    onLeft: vi.fn(),
    onRight: vi.fn(),
    onBlocked: vi.fn(),
    enabled: true,
    animate: true,
    ...over,
  };
  const { result } = renderHook(() => useSwipe(options));
  const el = document.createElement('div');
  result.current(el);
  return { el, options };
}

describe('a swipe the way that is not possible (D-168)', () => {
  it('the pull lights the far edge (more the further) and squeezes the card toward it', () => {
    const { el } = setup();
    // Pulled left (Next, not allowed) without letting go: the right edge lights up.
    const fire = (type: string, x: number) =>
      el.dispatchEvent(
        Object.assign(new Event(type), {
          pointerType: 'touch',
          pointerId: 1,
          clientX: 200 + x,
          clientY: 300,
        }),
      );
    fire('pointerdown', 0);
    fire('pointermove', -20);
    fire('pointermove', -60);
    const right = el.querySelector<HTMLElement>('.swipe-edge--right');
    expect(right?.style.opacity).toBe('0.5');
    expect(right).toHaveAttribute('aria-hidden', 'true');
    expect(el.style.transform).toContain('scaleX(0.985)');
    expect(el.style.transformOrigin).toBe('100% 50%');
    fire('pointermove', -200);
    expect(right?.style.opacity).toBe('1');
  });

  it('letting go: back to the middle, the light fades, and the buttons are told', () => {
    const { el, options } = setup();
    drag(el, -160);
    expect(options.onBlocked).toHaveBeenCalledOnce();
    expect(options.onLeft).not.toHaveBeenCalled();
    expect(el.style.transform).toBe('');
    expect(el.querySelector<HTMLElement>('.swipe-edge--right')?.style.opacity).toBe('0');
  });

  it('not for a short pull, a cancelled one, or a swipe the way that is allowed', () => {
    const { el, options } = setup();
    drag(el, -20); // under the flick distance
    drag(el, -160, 'pointercancel');
    drag(el, 25); // the allowed way, too short even for a flick: springs back
    expect(options.onBlocked).not.toHaveBeenCalled();
    expect(options.onRight).not.toHaveBeenCalled();
  });

  it('with "reduce motion": no light or movement, but the buttons are still told', () => {
    const { el, options } = setup({ animate: false });
    drag(el, -160);
    expect(el.querySelector('.swipe-edge')).toBeNull();
    expect(el.style.transform).toBe('');
    expect(options.onBlocked).toHaveBeenCalledOnce(); // the nudge itself stays still then
  });
});
