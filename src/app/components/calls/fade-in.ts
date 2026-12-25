/**
 * @file fade-in.ts
 * @description P1918 D6: one fade-in, played once from script. A CSS animation starts again each time its element comes back
 * from `display: none` (a phone's controls after a tap), so what arrives during a call fades this way. Nothing is hidden
 * while it waits: a browser that cannot animate shows it at once. With reduced motion nothing fades.
 */
export function fadeIn(el: HTMLElement | null, ms: number): void {
  if (!el || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' });
}
