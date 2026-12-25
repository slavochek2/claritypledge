/**
 * @file use-app-status-bar.ts
 * @description P1910 Part 2: in the Android app, the phone's status bar hides together with the call's controls and comes
 * back with them. Android's Back, pressed meanwhile, brings both back and does nothing else. An older app build has no such
 * request: only the controls hide there.
 */
import { useEffect, useRef } from 'react';
import { onAppBack, setAppStatusBarHidden } from '@/lib/store-app-call-view';

export function useAppStatusBar(hidden: boolean, onBack: () => void): void {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!hidden) return;
    void setAppStatusBarHidden(true);
    const off = onAppBack(() => back.current());
    return () => {
      off();
      void setAppStatusBarHidden(false);
    };
  }, [hidden]);
}
