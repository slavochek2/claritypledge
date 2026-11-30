/**
 * @file use-focus-trap.ts
 * @description P1711 D24: the call screen is a modal over the whole window, so keyboard focus moves into it when it
 * opens, Tab and Shift+Tab wrap inside it, and focus returns to where it was when it closes (review round 5, Gemini 8,
 * GLM 4). It only acts on Tab: it never pulls focus back on its own, because the incoming-call card (D21) and the
 * dialogs the chat panel opens in the page (outside the screen) keep their own focus. A Tab inside any of those is left
 * to them. A menu drawn inside the screen (the chat's message menu) has no Tab handling of its own, so the screen's
 * wrap applies there too (review round 5c, GLM delta 2), and a control hidden from view is never a wrap target
 * (Gemini delta 5, GLM delta 3). While the incoming card is up, a Tab from outside it goes into it, and closing the
 * screen never takes focus off it (Opus round 5c, L-3 and M-A). Focus the screen held when it closes under the card goes to
 * the card (review round 5d). The card itself uses this hook too, so Tab stays inside it (review round 5d, Gemini 2), and
 * when it closes over the open screen, focus goes to the screen rather than the page body (review round 5d, Opus N9).
 */
import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const OWN_FOCUS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Hidden by CSS (display: none, a closed panel): focus() on it does nothing, so a wrap to it would leave Tab stuck.
 *  A browser without checkVisibility (and jsdom) counts every control as shown. */
function shown(el: HTMLElement): boolean {
  return typeof el.checkVisibility !== 'function' || el.checkVisibility();
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert], [aria-hidden="true"]') && shown(el));
}

/** The incoming card (D21), a modal alertdialog drawn over the screen from outside it; the iPhone notice is not modal. */
function modalCard(root: HTMLElement): HTMLElement | null {
  const card = document.querySelector<HTMLElement>('[role="alertdialog"][aria-modal="true"]');
  return card && !root.contains(card) ? card : null;
}

/** The traps open now, oldest first: the call screen, then the incoming card over it. */
const openTraps: HTMLElement[] = [];

/** `returnTo`: where focus was before the trap appeared, when the trap's own control took it on mount (the card's Accept
 *  has autoFocus), so focus can go back there when it closes (review round 5e, GLM 1). */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, returnTo?: HTMLElement | null) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    openTraps.push(root);
    const at = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const before = returnTo ?? at;
    // The incoming card's Accept may already hold focus; anything else (the page underneath) gives it to this screen.
    if (!root.contains(at) && !at?.closest('[role="alertdialog"]')) root.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return;
      const at = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const owner = at?.closest(OWN_FOCUS);
      if (owner && !root.contains(owner)) return;
      // Review round 5c (Opus L-3): with the incoming card up, a Tab from anywhere else goes into the card, so its Accept
      // and Decline stay reachable by keyboard (below 1024 px it also hides the screen behind it).
      const scope = modalCard(root) ?? root;
      const items = focusables(scope);
      const first = items[0];
      const last = items[items.length - 1];
      const outside = !at || !scope.contains(at) || at === scope;
      let to: HTMLElement | undefined;
      if (outside) to = e.shiftKey ? last : first;
      else if (e.shiftKey && at === first) to = last;
      else if (!e.shiftKey && at === last) to = first;
      if (!to && !(outside && items.length === 0)) return;
      e.preventDefault();
      (to ?? root).focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openTraps.splice(openTraps.indexOf(root), 1);
      // Review round 5e (Opus R1): StrictMode (dev, and the e2e server) runs this cleanup once on mount with the trap still
      // on the page. Only a real close, which has taken it off the page by now, moves focus.
      if (root.isConnected) return;
      // Review round 5c (Opus M-A): only focus the screen held, or lost with it, goes back. Focus on the incoming card stays
      // there, or the next Enter would press the page's Call button behind the card.
      const now = document.activeElement;
      const lost = !now || now === document.body || root.contains(now);
      if (!lost) return;
      // Review round 5d (GLM, partial run): with the incoming card still up, focus goes to the card, not to the page
      // behind it. The card is gone from the page by now when it is the card's own trap closing, so this finds nothing.
      const card = modalCard(root);
      // Review round 5d (Opus N9): with another trap still open (the screen under the card), focus stays inside it. The
      // card's focus started on its own Accept, so it has no control of its own to go back to.
      // Review round 5e (Opus R2): a trap closing in the same commit is off the page already, though its cleanup is still to run.
      const under = openTraps.filter((t) => t.isConnected).at(-1);
      const back = before && before.isConnected && !root.contains(before) ? before : null;
      if (card) card.focus({ preventScroll: true });
      else if (back && (!under || under.contains(back))) back.focus({ preventScroll: true });
      else if (under?.isConnected) under.focus({ preventScroll: true });
    };
  }, [ref, returnTo]);
}
