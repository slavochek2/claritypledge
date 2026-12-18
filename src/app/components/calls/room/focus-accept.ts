/**
 * @file focus-accept.ts
 * @description P1857 D39: one open round per call, so while a request to you waits, asking brings its Accept into focus.
 */
const PULSE: Keyframe[] = [{ boxShadow: '0 0 0 0 rgb(37 99 235 / 0.7)' }, { boxShadow: '0 0 0 10px rgb(37 99 235 / 0)' }];

/** A mouse press shows no focus ring (Chrome draws it for the keyboard only), so Accept also pulses twice. After a tick:
 *  what was pressed may close first ("Who should listen?"). */
export function focusAccept(): void {
  setTimeout(() => {
    const accept = document.querySelector<HTMLElement>('[data-testid="listening-request-notice"] [data-testid="listening-accept"]');
    accept?.focus();
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    accept?.animate?.(PULSE, { duration: 700, iterations: 2 });
  }, 0);
}
