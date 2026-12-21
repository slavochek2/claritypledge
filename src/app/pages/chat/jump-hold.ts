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
/** Controls that use every scroll key themselves (a caret, a value, a choice). */
const USES_KEYS = 'input, textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="combobox"], [role="tablist"], [role="menu"], [role="listbox"], [role="radiogroup"], [role="tree"], [role="grid"], [role="treegrid"]';
/** Controls Space presses: everywhere else Space scrolls (a link too: Enter follows it, Space scrolls; review round 11). */
const USES_SPACE = 'button, summary, [role="button"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"], [role="option"]';
/** Whether an event is the reader moving the list, not a press on something inside it. A scroll key moves the list unless the focused
 *  control uses it (review round 9: Page Down from a card's button scrolls the list, and the hold must not pull it back). */
export function movesList(e: Event, el: HTMLElement): boolean {
  if (e.type === 'pointerdown') return e.target === el;
  if (e.type !== 'keydown') return true;
  if (e.defaultPrevented) return false; // a control inside took the key, so the list did not move (review round 11)
  const key = (e as KeyboardEvent).key;
  const t = e.target as HTMLElement | null;
  if (!SCROLL_KEYS.has(key) || !t || t === el) return SCROLL_KEYS.has(key);
  return !t.closest(USES_KEYS) && !(key === ' ' && t.closest(USES_SPACE));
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
/** An earlier page went in above: during a hold the jumped-to message back where the jump put it, whatever else changed meanwhile (review
 *  round 12); otherwise the message the reader had at the top back where they had it, and anything else that changed height above it
 *  meanwhile (a name arriving, a quote filling in) with it; with no such message, the list moved by what went in. */
export function keepPlaceAbove(el: HTMLElement, held: { current: Held | null }, place: { id: string; offset: number } | null, prevHeight: number): void {
  if (keepHeld(el, held)) return;
  const node = place ? el.querySelector<HTMLElement>(`[data-msg="${place.id}"]`) : null;
  if (place && node) el.scrollTop += offsetIn(el, node) - place.offset;
  else el.scrollTop += el.scrollHeight - prevHeight;
}
/** A new message at the end and a hold that ran out with no resize since to end it: the hold ends, and true when the list was at the bottom
 *  before the message went in, so it follows the bottom again (review round 9). */
export function endExpiredHold(el: HTMLElement, held: { current: Held | null }, prevHeight: number, slop: number): boolean {
  if (!held.current || holding(held)) return false;
  held.current = null;
  return prevHeight - el.scrollTop - el.clientHeight < slop;
}
