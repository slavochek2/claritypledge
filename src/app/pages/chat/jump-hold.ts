/**
 * @file jump-hold.ts
 * @description P1857 round 7 (D98): a jump in a chat list keeps its message where it put it while the content around it loads. The list turns
 * the browser's scroll anchoring off (it keeps the reader's place itself), so without this the cards above a message jumped to push it out
 * of view as they finish loading. The hold ends when the reader moves the list, or after HOLD_MS.
 */
/** P1857 round 7 (D98): how long a jump keeps its message where it put it while the cards above it finish loading. */
export const HOLD_MS = 6000;

export type Held = { id: string; offset: number; until: number };
/** Where a message sits below the top of the list. */
export const offsetIn = (el: HTMLElement, node: HTMLElement) => node.getBoundingClientRect().top - el.getBoundingClientRect().top;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);
/** Whether an event is the reader moving the list, not a press on something inside it. */
export function movesList(e: Event, el: HTMLElement): boolean {
  if (e.type === 'pointerdown') return e.target === el;
  if (e.type === 'keydown') {
    const t = e.target as HTMLElement | null;
    return SCROLL_KEYS.has((e as KeyboardEvent).key) && (t === el || !t?.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]'));
  }
  return true;
}
/** Whether a jump's hold still lasts. */
export const holding = (held: { current: Held | null }) => Boolean(held.current && Date.now() <= held.current.until);
/** The jumped-to message back where the jump put it, after the content above it grew or shrank (overflow-anchor is off, so the browser
 *  does not do it). False once the hold is over or the message is gone: the list behaves as before. */
export function keepHeld(el: HTMLElement, held: { current: Held | null }): boolean {
  const h = held.current;
  const node = h && Date.now() <= h.until ? el.querySelector<HTMLElement>(`[data-msg="${h.id}"]`) : null;
  if (!h || !node) {
    held.current = null;
    return false;
  }
  const drift = offsetIn(el, node) - h.offset;
  if (Math.abs(drift) >= 1) el.scrollTop += drift;
  return true;
}
