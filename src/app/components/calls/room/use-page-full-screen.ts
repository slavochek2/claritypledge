/**
 * @file use-page-full-screen.ts
 * @description P1909 section 5: while the call's controls are hidden, Android's browser is asked to hide its own bars too.
 * The whole page goes full screen, never the call alone: an incoming call and every dialog are drawn outside the call. Not
 * on an iPhone or iPad (Safari has it only for a plain video), and not in the store app, whose shell ends it at once.
 */
import { useEffect, useRef } from 'react';
import { isStoreApp } from '@/lib/store-app';

/** The one switch: false, and only the call's own controls hide. */
const FULL_SCREEN_WITH_HIDDEN_CONTROLS = true;

const offered = () => FULL_SCREEN_WITH_HIDDEN_CONTROLS && /Android/i.test(navigator.userAgent) && !isStoreApp() && document.fullscreenEnabled === true;

const leave = () => { if (document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => undefined); };

/** The hide that last asked for it, while it lasts. One request can still be answered after a newer one was made. */
let asking: object | null = null;

/** `onLeft`: full screen ended without us (Android's Back, a system screen). */
export function usePageFullScreen(on: boolean, onLeft: () => void): void {
  const left = useRef(onLeft);
  left.current = onLeft;
  useEffect(() => {
    if (!on || !offered()) return;
    const me = {};
    asking = me;
    let entered = false;
    const changed = () => {
      if (document.fullscreenElement === document.documentElement) entered = true;
      else if (entered) left.current();
    };
    document.addEventListener('fullscreenchange', changed);
    // Refused: only the call's controls are hidden. Granted after the controls came back: ended at once.
    document.documentElement.requestFullscreen().then(() => { if (asking === null) leave(); }, () => undefined);
    return () => {
      if (asking === me) asking = null;
      document.removeEventListener('fullscreenchange', changed);
      leave();
    };
  }, [on]);
}
