/**
 * @file use-other-filled.ts
 * @description P1857 round 7, D93 (D22's rule, D19): Accept is blue-bordered only while another filled button is on screen,
 * whatever shows it (an open panel, a question, the step card). It was outlined whenever a panel was open, also an ended
 * round's result, which has no filled button. "Filled" is what the eye sees: a visible button whose background is the
 * product's blue (the e2e D19 check counts the same).
 */
import { useEffect, useState, type RefObject } from 'react';

const FILLED = 'rgb(37, 99, 235)';
/** Often enough to follow a panel opening, seldom enough for a call screen whose meters and timers change all the time. */
const SETTLE_MS = 150;

function visible(el: HTMLElement): boolean {
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  return el.offsetParent !== null;
}

/** A filled button on screen outside `own`. */
export function otherFilledShown(own: Element | null, root: ParentNode = document): boolean {
  for (const b of Array.from(root.querySelectorAll<HTMLElement>('button, a[role="button"]'))) {
    if (own?.contains(b) || (b as HTMLButtonElement).disabled) continue;
    if (getComputedStyle(b).backgroundColor !== FILLED || !visible(b)) continue;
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
    return () => { mo.disconnect(); window.removeEventListener('resize', later); if (timer) clearTimeout(timer); };
  }, [own]);
  return other;
}
