/**
 * @file use-stage-tap.ts
 * @description P1909 section 1: a tap on the call's pictures. One finger, down and up within half a second, moved less than
 * 10 px, and not on anything that can be pressed. A second finger, a swipe and a pinch are not taps; a mouse never is.
 *
 * The finger is judged by pointer events and the tap acts on the click that follows. The browser has picked the click's
 * target by then, so controls that come back under the finger are not pressed by the same tap.
 */
import { useEffect, useRef, type RefObject } from 'react';

export const TAP_MS = 500;
export const TAP_PX = 10;

const PRESSABLE = 'button, a, input, select, textarea, label, summary, [role="button"], [role="link"], [role="dialog"], [role="alertdialog"], [contenteditable="true"]';

/** Within the stage only: the call screen around it is a dialog too. */
const isPressable = (stage: HTMLElement, target: EventTarget | null) => {
  const pressable = target instanceof Element ? target.closest(PRESSABLE) : stage;
  return pressable !== null && stage.contains(pressable);
};

interface Finger { id: number; x: number; y: number; at: number; still: boolean; up: boolean }

/** `mayStart`: read when the finger goes down, before anything else hears of it, so a tap that closes an open list or
 *  dialog only closes it. */
export function useStageTap(stage: RefObject<HTMLElement | null>, mayStart: () => boolean, onTap: () => void): void {
  const latest = useRef({ mayStart, onTap });
  latest.current = { mayStart, onTap };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let finger: Finger | null = null;
    const near = (f: Finger, e: PointerEvent) => Math.hypot(e.clientX - f.x, e.clientY - f.y) < TAP_PX;
    const down = (e: PointerEvent) => {
      if (!e.isPrimary) { if (finger) finger.still = false; return; }
      const counts = e.pointerType !== 'mouse' && e.target instanceof Node && el.contains(e.target) && !isPressable(el, e.target) && latest.current.mayStart();
      finger = counts ? { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp, still: true, up: false } : null;
    };
    const move = (e: PointerEvent) => { if (finger?.id === e.pointerId && !near(finger, e)) finger.still = false; };
    const up = (e: PointerEvent) => {
      if (finger?.id !== e.pointerId) return;
      finger.up = true;
      if (!near(finger, e) || e.timeStamp - finger.at >= TAP_MS) finger.still = false;
    };
    const cancel = (e: PointerEvent) => { if (finger?.id === e.pointerId) finger = null; };
    const click = (e: MouseEvent) => {
      const tapped = finger?.up === true && finger.still && !isPressable(el, e.target);
      finger = null;
      if (tapped) latest.current.onTap();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    // On the stage itself: iOS sends no click for a tap on a plain element unless something between it and the body listens.
    el.addEventListener('click', click);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      el.removeEventListener('click', click);
    };
  }, [stage]);
}
