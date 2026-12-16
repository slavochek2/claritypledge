/**
 * @file use-sheet-above-keyboard.ts
 * @description P1857: a phone's keyboard covers the bottom of the page. While it is up, a sheet over the call ends where the
 * keyboard starts and takes nearly the whole height above it, so what is typed stays in view.
 */
import type { CSSProperties } from 'react';
import { useSoftKeyboardInset } from '@/hooks/use-soft-keyboard-inset';

export function useSheetAboveKeyboard(isDesktop: boolean): CSSProperties | undefined {
  const inset = useSoftKeyboardInset();
  return isDesktop || inset === 0 ? undefined : { top: '3.75rem', bottom: inset };
}
