/**
 * @file open-dialog.ts
 * @description P1909 section 4: whether anything that asks for an answer stands over the call: a dialog, a question, another
 * call ringing, "Are you still there?". They belong to many parts and are drawn all over the page, so the page is asked
 * instead of each part. The call screen is a dialog itself and does not count.
 */
import { useEffect, useRef } from 'react';
import { CALL_SCREEN_ATTR } from '../call-screen-layer';

const DIALOG = `[role="dialog"]:not([${CALL_SCREEN_ATTR}]):not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"])`;

const drawn = (el: Element) => typeof el.checkVisibility !== 'function' || el.checkVisibility();

/** A panel of the page under the open call screen: covered, so it asks nothing now. Dialogs are drawn outside `#root`. */
const underTheCall = (el: Element) => {
  const screen = document.querySelector(`[${CALL_SCREEN_ATTR}]`);
  return screen !== null && !screen.contains(el) && el.closest('#root') !== null;
};

export const dialogOpen = (): boolean => [...document.querySelectorAll(DIALOG)].some((el) => drawn(el) && !underTheCall(el));

/** Calls `onOpen` when one opens; watches only while `on`. */
export function useWhenDialogOpens(on: boolean, onOpen: () => void): void {
  const opened = useRef(onOpen);
  opened.current = onOpen;
  useEffect(() => {
    if (!on || typeof MutationObserver === 'undefined') return;
    const look = () => { if (dialogOpen()) opened.current(); };
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'data-state', 'class', 'hidden'] });
    return () => watch.disconnect();
  }, [on]);
}
