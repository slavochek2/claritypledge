/**
 * @file HideControlsButton.tsx
 * @description P1909 section 6: the tap on the pictures for whoever cannot see or touch them. A screen reader finds it
 * whenever pressing it would do something; it is drawn only while it holds the keyboard's focus.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, type RefObject } from 'react';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { cn } from '@/lib/utils';
import { CALL_SCREEN_ATTR } from '../call-screen-layer';
import { DARK_OUTLINE, UNDER_TOP_BAR } from './room-style';
import type { HiddenControls } from './use-hidden-controls';

/** When the button goes while it holds the focus (a request came), the focus stays in the call unless something took it. */
function useFocusStaysInCall(button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    const el = button.current;
    const call = el?.closest<HTMLElement>(`[${CALL_SCREEN_ATTR}]`);
    let held = false;
    const note = () => { held = document.activeElement === el; };
    document.addEventListener('focusin', note);
    note();
    return () => {
      document.removeEventListener('focusin', note);
      if (held) setTimeout(() => { if (document.activeElement === document.body) call?.focus(); }, 0);
    };
  }, [button]);
}

type Props = { button: RefObject<HTMLButtonElement | null>; controls: Pick<HiddenControls, 'hidden' | 'offered' | 'toggle'> };

export function HideControlsButton({ button, controls }: Props) {
  return controls.offered ? <TheButton button={button} controls={controls} /> : null;
}

function TheButton({ button, controls }: Props) {
  useLanguage();
  useFocusStaysInCall(button);
  return (
    <button
      ref={button}
      type="button"
      data-testid="call-hide-controls"
      onClick={controls.toggle}
      className={cn('sr-only focus-visible:not-sr-only focus-visible:!absolute focus-visible:left-1/2 focus-visible:z-30 focus-visible:min-h-11 focus-visible:-translate-x-1/2 focus-visible:rounded-full focus-visible:!px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white', UNDER_TOP_BAR, DARK_OUTLINE)}
    >
      {controls.hidden ? CALL_SCREEN_COPY.showControls : CALL_SCREEN_COPY.hideControls}
    </button>
  );
}
