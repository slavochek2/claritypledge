/**
 * @file use-floating-window.ts
 * @description P1796: opens, styles and closes the floating call window (a document picture-in-picture window).
 * - Opens from the Pop out button (registered in the store) and, by itself, when the person leaves the tab: the browser's
 *   media-session "enter picture-in-picture" action, which Chrome fires for a page in a call (verified in the founder's
 *   Chrome, 2026-12-08).
 * - If the person closes the window themselves, it does not open by itself again until they press Pop out (agent decision
 *   under the founder's delegation). Chrome closes a window it opened by itself when the person comes back to the call tab;
 *   that is not a no: a window Chrome opened, closed as the call tab comes to the front (now or within a moment), leaves
 *   the tab-switch opening on. A window opened from Pop out and then closed is always the person's no.
 * - A refusal is silent: the call and any share go on (spec Invariants).
 * - The window closes when this hook's owner unmounts (the call ended, or the page went away).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { registerFloatingOpener } from './floating-window-store';

/** The part of the browser's documentPictureInPicture API this hook uses. */
interface DocumentPiP {
  window: Window | null;
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

export const FLOATING_WINDOW_SIZE = { width: 320, height: 240 } as const;

/** How long after a close the call tab may take to come to the front for the close to be Chrome's, not the person's. */
export const RETURN_GRACE_MS = 500;

/**
 * After a window Chrome opened by itself closes: calls `onNo` unless the call tab is at the front now or comes to the front
 * within RETURN_GRACE_MS (Chrome closing it on the person's return). Returns the call that stops waiting.
 */
export function awaitReturnToTab(onNo: () => void): () => void {
  if (document.visibilityState === 'visible') return () => {};
  const onVisibility = () => {
    if (document.visibilityState === 'visible') stop();
  };
  const timer = setTimeout(() => {
    stop();
    onNo();
  }, RETURN_GRACE_MS);
  function stop() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibility);
  }
  document.addEventListener('visibilitychange', onVisibility);
  return stop;
}

function pipApi(): DocumentPiP | null {
  return (window as unknown as { documentPictureInPicture?: DocumentPiP }).documentPictureInPicture ?? null;
}

const STYLE_SELECTOR = 'style, link[rel="stylesheet"]';

/** Copies the page's styles and its root classes into the window, then keeps adding styles the page adds later. */
export function mirrorStyles(from: Document, to: Document): () => void {
  const copies = new Map<Node, Node>();
  /** A copy whose link points at the page's resolved address: the window's own document has no base of the page's. */
  const cloneOf = (node: Element) => {
    const c = node.cloneNode(true) as Element;
    if (node instanceof HTMLLinkElement && c instanceof HTMLLinkElement && node.href) c.href = node.href;
    return c;
  };
  const copy = (node: Element) => {
    const c = cloneOf(node);
    copies.set(node, c);
    to.head.appendChild(c);
  };
  for (const node of from.querySelectorAll(STYLE_SELECTOR)) copy(node);
  const syncRoot = () => {
    to.documentElement.className = from.documentElement.className;
    // The page keeps room for a scrollbar; here, where scrollbars take room, that would cut the window's right edge (P1965).
    to.documentElement.setAttribute('style', `${from.documentElement.getAttribute('style') ?? ''};scrollbar-gutter:auto;overflow:hidden`);
    to.body.className = `${from.body.className} call-floating-window`.trim();
    // No browser margin or white page while a linked stylesheet is still loading in the window.
    // An open dialog keeps the page behind it from taking presses; this window is not behind it, and its Stay must work (P1965).
    to.body.setAttribute('style', `margin:0;background:#171717;${from.body.getAttribute('style') ?? ''};pointer-events:auto!important`);
  };
  syncRoot();
  if (typeof MutationObserver === 'undefined') return () => {};
  const added = new MutationObserver((records) => {
    for (const r of records) {
      for (const n of r.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n.matches(STYLE_SELECTOR)) copy(n);
        else for (const inner of n.querySelectorAll(STYLE_SELECTOR)) copy(inner);
      }
      for (const n of r.removedNodes) {
        copies.get(n)?.parentNode?.removeChild(copies.get(n) as Node);
        copies.delete(n);
      }
      // A style whose text changed in place (the dev server's updates): replace its copy.
      const owner = r.type === 'characterData' ? r.target.parentNode : r.target;
      if (r.type !== 'childList' || (owner instanceof Element && owner.matches(STYLE_SELECTOR))) {
        const old = owner instanceof Element && owner.matches(STYLE_SELECTOR) ? copies.get(owner) : undefined;
        if (old instanceof Element && owner instanceof Element) {
          // Replaced where it stands, so the cascade order of the window's styles stays the page's.
          const next = cloneOf(owner);
          old.replaceWith(next);
          copies.set(owner, next);
        }
      }
    }
  });
  // The whole document, as the first copy reads it: a style can be added to the body as well as the head.
  added.observe(from.documentElement, { childList: true, subtree: true, characterData: true });
  const root = new MutationObserver(syncRoot);
  root.observe(from.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  root.observe(from.body, { attributes: true, attributeFilter: ['class', 'style'] });
  return () => {
    added.disconnect();
    root.disconnect();
  };
}

function setEnterHandler(handler: (() => void) | null) {
  try {
    // An action this browser does not know throws; the Pop out button stays the way in.
    navigator.mediaSession?.setActionHandler('enterpictureinpicture' as MediaSessionAction, handler);
  } catch {
    /* not offered */
  }
}

/** The open floating window (render into its body), or null. */
export function useFloatingWindow(): Window | null {
  const [win, setWin] = useState<Window | null>(null);
  const winRef = useRef<Window | null>(null);
  const opening = useRef(false);
  const closingOurselves = useRef(false);
  const alive = useRef(true);
  /** Whether the open window was opened by Chrome on a tab switch, not by Pop out. */
  const openedByTabSwitch = useRef(false);
  const stopWaiting = useRef<() => void>(() => {});

  /** The window closed, not by us: the person's no, unless Chrome closed a window it opened as they came back. */
  const closedFromOutside = useCallback(() => {
    const no = () => {
      if (alive.current && !winRef.current && !opening.current) setEnterHandler(null);
    };
    if (openedByTabSwitch.current) stopWaiting.current = awaitReturnToTab(no);
    else no();
  }, []);

  const open = useCallback((byTabSwitch: boolean) => {
    const api = pipApi();
    if (!api) return;
    if (winRef.current) {
      winRef.current.focus();
      return;
    }
    if (opening.current) return;
    stopWaiting.current();
    opening.current = true;
    api.requestWindow({ ...FLOATING_WINDOW_SIZE }).then((w) => {
      opening.current = false;
      if (!alive.current) {
        w.close();
        return;
      }
      const stopMirror = mirrorStyles(document, w.document);
      openedByTabSwitch.current = byTabSwitch;
      w.addEventListener('pagehide', () => {
        stopMirror();
        winRef.current = null;
        setWin(null);
        if (!closingOurselves.current && alive.current) closedFromOutside();
        closingOurselves.current = false;
      }, { once: true });
      winRef.current = w;
      setWin(w);
    }, () => {
      // Refused (no user action, a policy, or another window open): silent, the call goes on.
      opening.current = false;
    });
  }, [closedFromOutside]);

  useEffect(() => {
    alive.current = true;
    const openOnTabSwitch = () => open(true);
    setEnterHandler(openOnTabSwitch);
    const unregister = registerFloatingOpener(() => {
      setEnterHandler(openOnTabSwitch);
      open(false);
    });
    return () => {
      alive.current = false;
      stopWaiting.current();
      unregister();
      setEnterHandler(null);
      if (winRef.current) {
        closingOurselves.current = true;
        winRef.current.close();
        winRef.current = null;
      }
    };
  }, [open]);

  return win;
}
