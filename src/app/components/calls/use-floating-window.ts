/**
 * @file use-floating-window.ts
 * @description P1796: opens, styles and closes the floating call window (a document picture-in-picture window).
 * - Opens from the Pop out button (registered in the store) and, by itself, when the person leaves the tab: the browser's
 *   media-session "enter picture-in-picture" action, which Chrome fires for a page in a call (verified in the founder's
 *   Chrome, 2026-12-08).
 * - If the person closes the window themselves, it does not open by itself again until they press Pop out (agent decision
 *   under the founder's delegation). Chrome closes a window it opened by itself when the person comes back to the call tab;
 *   that is not a no, so a close counts as one only while the call tab is still in the background a moment later.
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
export const RETURN_GRACE_MS = 1000;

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
    to.documentElement.setAttribute('style', from.documentElement.getAttribute('style') ?? '');
    to.body.className = `${from.body.className} call-floating-window`.trim();
    // No browser margin or white page while a linked stylesheet is still loading in the window.
    to.body.setAttribute('style', `margin:0;background:#171717;${from.body.getAttribute('style') ?? ''}`);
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

  const open = useCallback(() => {
    const api = pipApi();
    if (!api) return;
    if (winRef.current) {
      winRef.current.focus();
      return;
    }
    if (opening.current) return;
    opening.current = true;
    api.requestWindow({ ...FLOATING_WINDOW_SIZE }).then((w) => {
      opening.current = false;
      if (!alive.current) {
        w.close();
        return;
      }
      const stopMirror = mirrorStyles(document, w.document);
      w.addEventListener('pagehide', () => {
        stopMirror();
        winRef.current = null;
        setWin(null);
        // Closed by the person while away from the call tab: no opening by itself again until they press Pop out. Closed as
        // they came back to the call tab (Chrome does this to a window it opened): the next tab switch opens it again.
        if (!closingOurselves.current && alive.current) {
          setTimeout(() => {
            if (alive.current && !winRef.current && document.visibilityState !== 'visible') setEnterHandler(null);
          }, RETURN_GRACE_MS);
        }
        closingOurselves.current = false;
      }, { once: true });
      winRef.current = w;
      setWin(w);
    }, () => {
      // Refused (no user action, a policy, or another window open): silent, the call goes on.
      opening.current = false;
    });
  }, []);

  useEffect(() => {
    alive.current = true;
    setEnterHandler(open);
    const unregister = registerFloatingOpener(() => {
      setEnterHandler(open);
      open();
    });
    return () => {
      alive.current = false;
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
