/**
 * @file use-soft-keyboard-inset.ts
 * @description P1835: how many layout pixels at the bottom of the page a phone's on-screen keyboard hides (0 when none).
 *
 * Chrome on Android (default `resizes-visual`) keeps the layout height and shrinks only the visual viewport when the
 * keyboard opens. Focus is not a proxy: Android's Back gesture closes the keyboard while the input keeps focus, and
 * hardware keyboards never open one. Two separate measurements:
 * - detection: the visual height times the zoom scale, so a pinch-zoom alone is never mistaken for a keyboard;
 * - clearance: the layout below the visual viewport's bottom edge, which is what content must scroll past.
 * Listens to visualViewport resize/scroll and window resize only (no polling, no requests).
 */
import { useEffect, useState } from 'react';

/** A keyboard takes far more than browser-toolbar jitter; 150px separates the two on every phone measured. */
const KEYBOARD_MIN_PX = 150;

/** Pure part, exported for tests. */
export function keyboardInset(layoutHeight: number, visualHeight: number, scale: number, offsetTop: number): number {
  if (layoutHeight - visualHeight * scale <= KEYBOARD_MIN_PX) return 0;
  return Math.max(0, Math.round(layoutHeight - (offsetTop + visualHeight)));
}

export function useSoftKeyboardInset(): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => setInset(keyboardInset(window.innerHeight, vv.height, vv.scale, vv.offsetTop));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('resize', update); // innerHeight can settle after the visual viewport's resize
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
  }, []);
  return inset;
}
