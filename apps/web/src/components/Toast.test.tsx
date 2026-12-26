import { act, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { ToastProvider, useToast, useToastLift } from './Toast';

/** Where toasts show (PRD §9.7, D-303). Synthetic content only. */

function Shows({ message }: { message: string }) {
  const toast = useToast();
  useEffect(() => toast.show({ message }), [toast, message]);
  return null;
}

function Lifted() {
  useToastLift('11rem');
  return null;
}

const lift = () => document.documentElement.style.getPropertyValue('--toast-lift');

describe('toasts', () => {
  it('desktop: at the bottom end, raised by a page that asks (the practice) until it goes', () => {
    const { rerender } = render(
      <ToastProvider>
        <Shows message="Card saved" />
        <Lifted />
      </ToastProvider>,
    );
    const area = screen.getByText('Card saved').closest('[aria-live="polite"]')!;
    // Bottom end on desktop, not the top: Save and the ⋯ menu sit at the top end of admin pages.
    expect(area).toHaveClass('md:end-6', 'md:bottom-[var(--toast-lift,6rem)]');
    expect(area.className).not.toMatch(/md:top-/);
    expect(lift()).toBe('11rem');
    act(() =>
      rerender(
        <ToastProvider>
          <Shows message="Card saved" />
        </ToastProvider>,
      ),
    );
    expect(lift()).toBe('');
  });
});
