/**
 * @file at-the-call.ts
 * @description P1965: whether the person is at the call now, for a notification that must come only when they are not. At the
 * call: its page is shown and is the window in use, or the floating call window is (a press or typing there). Not at the call:
 * another tab, another app over or beside the browser, and in the Android app the app put away or shrunk to its small window.
 */
import { isStoreApp } from '@/lib/store-app';
import { appFloating, subscribeAppFloating } from '@/lib/store-app-call-view';
import { floatingWindow, subscribeFloatingWindow } from './floating-window-store';

/** Going from the page to the floating window leaves one before it enters the other: only an absence this long counts. */
export const AWAY_AFTER_MS = 300;

export function isAway(): boolean {
  const hidden = document.visibilityState === 'hidden';
  // The app fills the screen when it is shown: the keyboard or the phone's own panels taking the focus is not leaving it.
  if (isStoreApp()) return hidden || appFloating();
  if (floatingWindow()?.document.hasFocus()) return false;
  return hidden || !document.hasFocus();
}

/** Calls `onChange` at once (`first`), then at every change. Returns the call that stops it. */
export function watchAway(onChange: (away: boolean, first: boolean) => void): () => void {
  let away = isAway();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    const next = isAway();
    if (next === away) return;
    away = next;
    onChange(away, false);
  };
  const look = () => {
    clearTimeout(timer);
    if (isAway()) timer = setTimeout(settle, AWAY_AFTER_MS);
    else settle();
  };
  let small: Window | null = null;
  const followSmall = () => {
    small?.removeEventListener('focus', look);
    small?.removeEventListener('blur', look);
    small = floatingWindow();
    small?.addEventListener('focus', look);
    small?.addEventListener('blur', look);
    look();
  };
  onChange(away, true);
  document.addEventListener('visibilitychange', look);
  window.addEventListener('focus', look);
  window.addEventListener('blur', look);
  const stopApp = subscribeAppFloating(look);
  const stopSmall = subscribeFloatingWindow(followSmall);
  followSmall();
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', look);
    window.removeEventListener('focus', look);
    window.removeEventListener('blur', look);
    small?.removeEventListener('focus', look);
    small?.removeEventListener('blur', look);
    stopApp();
    stopSmall();
  };
}
