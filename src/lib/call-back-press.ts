/**
 * @file call-back-press.ts
 * @description P1946: what somebody pressed on the "call me back" email's page (CallLinkPage) before they were signed in, for the page
 * that opens after it (CallBackPage). Kept in this tab's memory, never in an address: a link must not be able to ring anybody. A
 * reload on the way loses it, and then the page simply shows its button.
 */
export type CallBackPress = 'call' | 'chat';

/** Longer than a slow sign-in, shorter than coming back to the email later. */
const KEPT_MS = 60_000;
let kept: { page: string; press: CallBackPress; at: number } | null = null;

export function keepPress(page: string, press: CallBackPress): void {
  kept = { page, press, at: Date.now() };
}

/** The press that led to this page, or null. */
export function pressFor(page: string): CallBackPress | null {
  return kept && kept.page === page && Date.now() - kept.at < KEPT_MS ? kept.press : null;
}

/** One press does one thing: whoever read it forgets it. */
export function forgetPress(): void {
  kept = null;
}
