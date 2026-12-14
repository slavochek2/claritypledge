import { useSyncExternalStore } from 'react';

/**
 * P1711: while the full-screen call screen is up it covers the page, so Escape is the call screen's: with the Mirror in its
 * panel it closes the Mirror, otherwise it minimises the call. A page's own Escape (the chat page closing its side panel)
 * stands down then, so one press never does both (review round 109, Gemini 1). The screen carries this attribute.
 */
export const CALL_SCREEN_ATTR = 'data-call-screen';

export function callScreenUp(): boolean {
  return document.querySelector(`[${CALL_SCREEN_ATTR}]`) !== null;
}

const findCallScreen = () => document.querySelector<HTMLElement>(`[${CALL_SCREEN_ATTR}]`);

/** The screen is a direct child of the page body (a portal), so watching the body's own children is enough. */
function watchCallScreen(changed: () => void): () => void {
  const seen = new MutationObserver(changed);
  seen.observe(document.body, { childList: true });
  return () => seen.disconnect();
}

/** The open call screen, or null. P1845: an app-wide notice is drawn inside it, where Tab and screen readers can reach it. */
export function useCallScreenElement(): HTMLElement | null {
  return useSyncExternalStore(watchCallScreen, findCallScreen, () => null);
}
