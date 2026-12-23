/**
 * @file one-filled.ts
 * @description P1857 round 9, D110 (founder: "a new button arrives and it changes colors"): a button's look is decided when
 * it appears and never changes while it is shown. The first filled button on the call keeps its fill; one that arrives while
 * another is filled arrives blue-bordered (`data-call-quiet`, drawn in index.css). So there are never two (D19) but for a
 * host's Admit (D130), and nothing
 * on screen changes colour. It replaced the yielding of D22 and D93, where a shown button lost its fill to a new one.
 *
 * "Filled" is the product's blue (`bg-blue-600`) on a button or link that asks to be pressed. A dialog over the call is a
 * layer of its own: what is behind it is not in reach. A button hidden, or scrolled out of its list, and shown again arrives
 * again. The answer comes before the browser draws (a MutationObserver runs right after React's changes), so no button is
 * ever seen in the other look.
 */
import { useEffect, type RefObject } from 'react';
import { CALL_SCREEN_ATTR } from '../call-screen-layer';

export const QUIET_ATTR = 'data-call-quiet';
/** Round 12, D130: a host's Admit. It keeps its fill beside any other filled button and takes nobody else's. */
export const ALWAYS_FILLED_ATTR = 'data-call-always-filled';

const FILLED = 'button[class~="bg-blue-600"], a[class~="bg-blue-600"]';
/** Not asking to be pressed: a control that shows on or off (the call's own buttons, a pressed choice), a name in a message, a
 *  message's play button (an icon with no words). Nor Admit, which stands outside the count (D130). */
const STATE = `[aria-pressed="true"], [data-testid="call-controls-bar"] *, [data-testid="mention-chip"], [${ALWAYS_FILLED_ATTR}]`;
/** Its Send and microphone are icons too, but they are the chat's own filled button (D19). */
const COMPOSER = '[data-testid="composer"]';
const MODAL = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';

function drawn(el: HTMLElement): boolean {
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true });
  return !el.closest('.hidden, .invisible, [hidden]'); // jsdom has no layout
}

/** Its middle is outside a list or panel that scrolls. Both move together, so a sheet sliding in is not scrolled out. */
function scrolledOut(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth) continue;
    if (!/auto|scroll/.test(getComputedStyle(box).overflowY + getComputedStyle(box).overflowX)) continue;
    const b = box.getBoundingClientRect();
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) return true;
  }
  return false;
}

/** A dialog of its own over the call, or the call itself. A menu's popup belongs to what is around it. */
function layerOf(el: Element, call: Element): Element {
  const dialog = el.closest(MODAL);
  return !dialog || dialog === call || dialog.contains(call) || dialog.closest('[data-radix-popper-content-wrapper]') ? call : dialog;
}

/** Keeps each shown button's look, and decides it for the ones that arrived. `call`: the call screen; the page under it does
 *  not count. */
export function makeFillKeeper(call: Element) {
  const kept = new Map<HTMLElement, 'filled' | 'quiet'>();
  const inCall = (el: Element) => call.contains(el) || !el.closest('#root');
  const speaks = (el: HTMLElement) => el.textContent !== '' || el.closest(COMPOSER) !== null;
  const asks = (el: HTMLElement) => el.isConnected && el.matches(FILLED) && !el.matches(STATE) && speaks(el) && inCall(el);

  const settle = () => {
    for (const el of kept.keys()) if (!asks(el) || !drawn(el) || scrolledOut(el)) kept.delete(el);
    for (const el of document.querySelectorAll(`[${QUIET_ATTR}]`)) if (!el.matches(FILLED)) el.removeAttribute(QUIET_ATTR);
    const arrived = [...document.querySelectorAll<HTMLElement>(FILLED)].filter((el) => !kept.has(el) && asks(el) && drawn(el));
    const away = new Set(arrived.filter(scrolledOut));
    const isTaken = (el: HTMLElement) => {
      const layer = layerOf(el, call);
      return [...kept].some(([other, look]) => look === 'filled' && layerOf(other, call) === layer);
    };
    for (const el of arrived) {
      if (away.has(el)) continue;
      const taken = isTaken(el);
      kept.set(el, taken ? 'quiet' : 'filled');
      el.toggleAttribute(QUIET_ATTR, taken);
    }
    // One scrolled out holds nothing, but already has the look it would arrive with: scrolled to, it does not change in view.
    for (const el of away) el.toggleAttribute(QUIET_ATTR, isTaken(el));
  };
  const clear = () => {
    for (const el of document.querySelectorAll(`[${QUIET_ATTR}]`)) el.removeAttribute(QUIET_ATTR);
    kept.clear();
  };
  return { settle, clear };
}

/** For as long as the call screen is up. `within`: anything on it. */
export function useOneFilled(within: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const own = within.current;
    if (!own) return;
    const keeper = makeFillKeeper(own.closest(`[${CALL_SCREEN_ATTR}]`) ?? own.parentElement ?? own);
    keeper.settle();
    const watch = new MutationObserver(keeper.settle);
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-state', 'open', 'aria-pressed'] });
    window.addEventListener('resize', keeper.settle);
    document.addEventListener('scroll', keeper.settle, { capture: true, passive: true });
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', keeper.settle);
      document.removeEventListener('scroll', keeper.settle, { capture: true });
      keeper.clear();
    };
  }, [within]);
}
