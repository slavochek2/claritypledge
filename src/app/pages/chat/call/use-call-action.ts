/**
 * @file use-call-action.ts
 * @description P1946: what the header's Call button would do in a chat now, for the other places that offer that call (the request's
 * card, the page behind its email). Reads nothing itself: it follows the kept answer to "may I call here" (call-offer-reads.ts).
 */
import { useCallback, useSyncExternalStore } from 'react';
import { callBusy, type CallContextValue } from '@/app/contexts/call-context';
import { cachedOffer, subscribeOfferAnswers } from './call-offer-reads';
import { ROOM_CALL_COPY } from './call-room-copy';
import { CALL_HEADER_COPY } from './call-screen-copy';

/** The kept answer: undefined not read yet, null the last read failed. */
export function useKeptOffer(id: string, account: string | null): boolean | null | undefined {
  return useSyncExternalStore(subscribeOfferAnswers, useCallback(() => cachedOffer(id, account), [id, account]));
}

/** Null when the header offers no call, or this chat's call is on screen already. `label`: the button's words outside a call.
 *  `starts`: a new call, with none to return to or to leave. */
export function useCallAction(ctx: CallContextValue | null, id: string, label: string): { label: string; starts: boolean; run: () => void } | null {
  const offered = useKeptOffer(id, ctx?.account ?? null);
  if (!ctx || offered !== true) return null;
  if ((ctx.conversationId === id && callBusy(ctx.call.status)) || ctx.direct.outgoing?.conversationId === id) {
    return ctx.screenOpen ? null : { label: CALL_HEADER_COPY.returnToCall, starts: false, run: () => ctx.setScreenOpen(true) };
  }
  const elsewhere = callBusy(ctx.call.status) || ctx.direct.outgoing !== null;
  return { label: elsewhere ? ROOM_CALL_COPY.switchToThis : label, starts: !elsewhere, run: () => ctx.ring(id, false) };
}
