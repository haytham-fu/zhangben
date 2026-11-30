import { useEffect } from 'react';

const INTERACTIVE_SELECTOR = [
  '.btn',
  '.btn-icon',
  '.chip',
  '.ios-row-btn',
  '.cat-btn',
  '.pay-sheet-btn',
  '.food-where-btn',
  '.pantry-pick-btn',
  '.tx-item',
  '.tx-filter-btn',
  '.cal-cell:not(.cal-pad)',
  '.toggle',
  '.palette-swatch',
  '.fixed-rule-card',
  '.wallet-color-swatch',
].join(',');

const MIN_PRESS_MS = 95;

/**
 * Guarantees crisp, unmistakable tactile press feedback on iOS Safari & mobile web:
 * 1. Registers a passive touchstart listener so iOS Safari activates :active styles.
 * 2. Applies `.is-pressed` immediately on pointerdown with a minimum 95ms dwell time
 *    so even rapid 40ms taps show a clear press-in and spring rebound.
 */
export function useTactileFeedback(): void {
  useEffect(() => {
    const noopTouch = () => {};
    document.addEventListener('touchstart', noopTouch, { passive: true });

    let activeEl: HTMLElement | null = null;
    let pressedAt = 0;
    let releaseTimer: number | null = null;

    const clearPress = (el: HTMLElement | null) => {
      if (!el) return;
      el.classList.remove('is-pressed');
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target instanceof Element
        ? e.target.closest<HTMLElement>(INTERACTIVE_SELECTOR)
        : null;
      if (!target) return;
      if (target instanceof HTMLButtonElement && target.disabled) return;

      if (releaseTimer !== null) {
        window.clearTimeout(releaseTimer);
        releaseTimer = null;
      }
      if (activeEl && activeEl !== target) {
        clearPress(activeEl);
      }

      activeEl = target;
      pressedAt = performance.now();
      target.classList.add('is-pressed');
    };

    const onPointerRelease = () => {
      if (!activeEl) return;
      const el = activeEl;
      const elapsed = performance.now() - pressedAt;
      const remaining = Math.max(0, MIN_PRESS_MS - elapsed);

      if (remaining === 0) {
        clearPress(el);
        activeEl = null;
      } else {
        releaseTimer = window.setTimeout(() => {
          clearPress(el);
          if (activeEl === el) activeEl = null;
          releaseTimer = null;
        }, remaining);
      }
    };

    const onPointerCancel = () => {
      if (releaseTimer !== null) {
        window.clearTimeout(releaseTimer);
        releaseTimer = null;
      }
      clearPress(activeEl);
      activeEl = null;
    };

    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerRelease, { passive: true });
    window.addEventListener('pointercancel', onPointerCancel, { passive: true });
    window.addEventListener('scroll', onPointerCancel, { passive: true, capture: true });

    return () => {
      document.removeEventListener('touchstart', noopTouch);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerRelease);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('scroll', onPointerCancel, { capture: true });
      if (releaseTimer !== null) window.clearTimeout(releaseTimer);
      clearPress(activeEl);
    };
  }, []);
}
