/**
 * @file store-app-call-view.ts
 * @description P1910: how a call looks in the Android app when the person leaves it or hides its controls. The page tells
 * the app ahead of time, and the app answers only the trusted page (StoreShellPlugin, CallView.java); outside the app, or in
 * an app build without these requests, every call here does nothing and leaving the app works as before.
 * - tellAppCallMayFloat: leaving the app now shrinks the call to Android's own floating window.
 * - watchAppFloating / useAppFloating / appFloating: the app is that small window now. The page counts as visible there.
 * - setAppStatusBarHidden, onAppBack: the phone's status bar while the call's controls are hidden, and Back pressed then.
 */
import { useSyncExternalStore } from 'react';
import { CALL_FLOATS_IN_APP } from '@/lib/app-call-floats';
import { listen, quietly, shell } from '@/lib/store-app-calls';

/** The app build can float a call. Whether this phone can is the app's to know. */
export function appCanFloatCalls(): boolean {
  return CALL_FLOATS_IN_APP && typeof shell()?.setCallFloat === 'function';
}

/** `wide`: the picture is a shared screen, not a person. */
export async function tellAppCallMayFloat(on: boolean, wide: boolean): Promise<void> {
  if (!appCanFloatCalls()) return;
  await quietly(() => shell()?.setCallFloat?.({ on, wide }));
}

let floating = false;
const listeners = new Set<() => void>();

function setFloating(next: boolean): void {
  if (floating === next) return;
  floating = next;
  listeners.forEach((l) => l());
}

export function appFloating(): boolean {
  return floating;
}

export function subscribeAppFloating(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useAppFloating(): boolean {
  return useSyncExternalStore(subscribeAppFloating, appFloating, () => false);
}

/** Follows the app's window for as long as something watches; returns the call that stops it. */
export function watchAppFloating(): () => void {
  if (!appCanFloatCalls()) return () => {};
  const off = listen('callFloating', (d) => setFloating(d?.floating === true));
  return () => {
    off();
    setFloating(false);
  };
}

export async function setAppStatusBarHidden(hidden: boolean): Promise<void> {
  await quietly(() => shell()?.setStatusBar?.({ hidden }));
}

/** Android's Back, pressed while the status bar was hidden: the app has brought the bar back and done nothing else. */
export function onAppBack(fn: () => void): () => void {
  return typeof shell()?.setStatusBar === 'function' ? listen('callBack', () => fn()) : () => {};
}
