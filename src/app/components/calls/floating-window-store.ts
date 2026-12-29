/**
 * @file floating-window-store.ts
 * @description P1796: the small, always-loaded link between the call screen's Pop out button and the floating call window,
 * whose code loads only once a call is live (decisions.md 2026-11-30, the engine chunk ruling). The loaded window registers
 * how to open itself here; the button shows only while one is registered, so a browser without the feature, or a page with
 * no live call, never shows it.
 */
import { useEffect, useSyncExternalStore } from 'react';

type Opener = () => void;

let opener: Opener | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** The loaded window registers its open action; the returned call takes it back. */
export function registerFloatingOpener(open: Opener): () => void {
  opener = open;
  emit();
  return () => {
    if (opener === open) {
      opener = null;
      emit();
    }
  };
}

/** The Pop out press: runs in the click, so the browser counts it as the person's own action. */
export function openFloatingWindow(): void {
  opener?.();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

let screenEnd: (() => void) | null = null;

/**
 * While the call screen is up, its End/Leave (which also closes an open listening round) is the window's too, so the two
 * buttons do the same thing. Returns the call that takes it back.
 */
export function registerScreenEnd(end: () => void): () => void {
  screenEnd = end;
  return () => {
    if (screenEnd === end) screenEnd = null;
  };
}

/** The call screen hands its End to the window while it is mounted; returns it unchanged. */
export function useEndSharedWithFloatingWindow(end: () => void): () => void {
  useEffect(() => registerScreenEnd(end), [end]);
  return end;
}

/** The call screen's end action, or null while the screen is minimised (the window then leaves as the call bar does). */
export function currentScreenEnd(): (() => void) | null {
  return screenEnd;
}

/** Whether a Pop out button may show now. */
export function useFloatingWindowAvailable(): boolean {
  return useSyncExternalStore(subscribe, () => opener !== null, () => false);
}

let windowOpen = false;
const openListeners = new Set<() => void>();

/** P1825 §5: the floating window reports when it is open, so the host's waiting list keeps being read while the page is hidden. */
export function setFloatingWindowOpen(open: boolean): void {
  if (windowOpen === open) return;
  windowOpen = open;
  for (const l of openListeners) l();
}

export function useFloatingWindowOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      openListeners.add(l);
      return () => void openListeners.delete(l);
    },
    () => windowOpen,
    () => false,
  );
}

let openWindow: Window | null = null;
const windowListeners = new Set<() => void>();

/** P1965: the floating window itself, so the page can tell when it is the window in use. */
export function setFloatingWindow(win: Window | null): void {
  if (openWindow === win) return;
  openWindow = win;
  for (const l of windowListeners) l();
}

export function floatingWindow(): Window | null {
  return openWindow;
}

export function subscribeFloatingWindow(l: () => void): () => void {
  windowListeners.add(l);
  return () => void windowListeners.delete(l);
}

/** The browser offers a document picture-in-picture window (feature check only, never a browser name). */
export function floatingWindowSupported(): boolean {
  return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
}
