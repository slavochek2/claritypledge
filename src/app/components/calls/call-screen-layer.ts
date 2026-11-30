/**
 * P1711: while the full-screen call screen is up it covers the page, so Escape is the call screen's: with the Mirror in its
 * panel it closes the Mirror, otherwise it minimises the call. A page's own Escape (the chat page closing its side panel)
 * stands down then, so one press never does both (review round 109, Gemini 1). The screen carries this attribute.
 */
export const CALL_SCREEN_ATTR = 'data-call-screen';

export function callScreenUp(): boolean {
  return document.querySelector(`[${CALL_SCREEN_ATTR}]`) !== null;
}
