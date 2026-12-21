/**
 * @file use-other-filled.ts
 * @description P1857 round 7, D93 (D22's rule, D19): Accept is blue-bordered only while another filled button is on screen,
 * whatever shows it (an open panel, a question, the step card). It was outlined whenever a panel was open, also an ended
 * round's result, which has no filled button. "Filled" is what the eye sees: a visible button whose background is the
 * product's blue and that nothing covers (the e2e D19 check counts the same).
 */
import { useEffect, useState, type RefObject } from 'react';

const FILLED = 'rgb(37, 99, 235)';
/** Often enough to follow a panel opening, seldom enough for a call screen whose meters and timers change all the time. */
const SETTLE_MS = 150;

function visible(el: HTMLElement): boolean {
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  return el.offsetParent !== null;
}

/** Nothing covers the button at its centre (the chat page under the call screen is "visible" but not seen). */
function onTop(el: HTMLElement): boolean {
  if (typeof document.elementFromPoint !== 'function') return true; // jsdom: no layout
  const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return top !== null && el.contains(top);
}

/** A filled button on screen outside `own`. A pressed choice that shows a state (a point's position, `aria-pressed`) is not a
 *  button asking to be pressed, so it does not count (D19: controls that show on or off do not count). */
export function otherFilledShown(own: Element | null, root: ParentNode = document): boolean {
  for (const b of Array.from(root.querySelectorAll<HTMLElement>('button:not([aria-pressed="true"]), a[role="button"]'))) {
    if (own?.contains(b) || (b as HTMLButtonElement).disabled) continue;
    if (getComputedStyle(b).backgroundColor !== FILLED || !visible(b) || !onTop(b)) continue;
    return true;
  }
  return false;
}

export function useOtherFilled(own: RefObject<HTMLElement | null>): boolean {
  const [other, setOther] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => { timer = null; setOther(otherFilledShown(own.current)); };
    const later = () => { if (!timer) timer = setTimeout(check, SETTLE_MS); };
    check();
    const mo = new MutationObserver(later);
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'disabled', 'data-state', 'open', 'style'] });
    window.addEventListener('resize', later);
    // A scroll moves a filled button into or out of sight with no change to the page (round 7 review): any scroll, in any list.
    document.addEventListener('scroll', later, { capture: true, passive: true });
    return () => {
      mo.disconnect();
      window.removeEventListener('resize', later);
      document.removeEventListener('scroll', later, { capture: true });
      if (timer) clearTimeout(timer);
    };
  }, [own]);
  return other;
}
