/**
 * @file update-screen-shown.ts
 * @description P1928: whether the Android app's "Update the app" screen lies over the page now. A chat under it is not
 * being read, so its messages stay unread and its phone notification stays (P1930, use-call-card-over.ts).
 */
import { useLayoutEffect, useSyncExternalStore } from 'react';

let shown = false;
const listeners = new Set<() => void>();
function set(next: boolean): void {
  if (shown === next) return;
  shown = next;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export function useUpdateScreenShown(): boolean {
  return useSyncExternalStore(subscribe, () => shown, () => false);
}
/** Called by the screen itself. A layout effect, so a chat learns of it before its own effects mark anything read. */
export function useReportUpdateScreenShown(next: boolean): void {
  useLayoutEffect(() => {
    set(next);
    return () => set(false);
  }, [next]);
}
