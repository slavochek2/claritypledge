/**
 * @file use-call-screen-actions.ts
 * @description The call screen's Leave (bounded while a round is open; P1777 D3: a group or event Leave keeps the screen
 * with Rejoin) and P1777 D2's people list wiring. Split from CallScreen.tsx (quality ratchet).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { consumePeopleOpen, peekPeopleOpen, subscribePeopleOpen } from './call-people-intent';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { useCallListeningWiring } from './use-call-listening-wiring';
import { useCallPeople } from './use-call-people';

export interface PeopleWiring {
  open: boolean;
  list: ReturnType<typeof useCallPeople>;
  toggle: () => void;
  close: () => void;
}

/** P1777: while the list is open, Chat goes back to the chat (round included); it never closes the hidden chat behind it. */
export function chatOrBack(people: PeopleWiring, chatOpen: boolean, onChat: () => void): () => void {
  return () => {
    if (!people.open) return onChat();
    people.close();
    if (!chatOpen) onChat();
  };
}

/** P1777: the Chat control reads as open only when the chat is on screen, not while the list covers it. */
export function chatControlOpen(chatShown: boolean, people: PeopleWiring): boolean {
  return chatShown && !people.open;
}

/** P1777 D2: the people list's open state and rows (from the call's own tiles; profiles from the chat's own read). */
export function usePeopleWiring(tiles: CallContextValue['call']['tiles'], inCall: boolean, authors: Record<string, ChatAuthor> | undefined, root: RefObject<HTMLDivElement | null>): PeopleWiring {
  const [open, setOpen] = useState(peekPeopleOpen);
  // P1825 §5: a request to open People (the pill, the floating window's chip, the popup's View) opens it, now or on mount.
  useEffect(() => {
    const take = () => { if (consumePeopleOpen()) setOpen(true); };
    take();
    return subscribePeopleOpen(take);
  }, []);
  const shown = open && inCall;
  const list = useCallPeople(tiles, shown, authors);
  const close = useCallback(() => {
    setOpen(false);
    root.current?.querySelector<HTMLElement>('[data-testid="call-people"]')?.focus();
  }, [root]);
  const toggle = useCallback(() => setOpen((o) => !o), []);
  return { open: shown, list, toggle, close };
}

let latestActiveCallConvId: string | null = null;

export function useBoundedCallLeave(
  ctx: CallContextValue,
  originConvId: string,
  listening: ReturnType<typeof useCallListeningWiring>['listening'],
  /** P1777 D3: a Leave keeps the screen with Rejoin (P1793: a one-on-one too, unless that Leave ended the call). */
  afterLeave: boolean,
) {
  const leavingRef = useRef(false);
  latestActiveCallConvId = ctx.conversationId ?? originConvId;
  return useCallback(() => {
    if (!listening.openRound) { void ctx.leave({ afterLeave }); return; }
    if (leavingRef.current) return;
    leavingRef.current = true;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (latestActiveCallConvId && latestActiveCallConvId !== originConvId) { leavingRef.current = false; return; }
      void Promise.resolve(ctx.leave({ afterLeave })).finally(() => { leavingRef.current = false; });
    };
    timer = setTimeout(finish, 1500);
    void listening.endOnLeave().finally(finish);
  }, [ctx, originConvId, listening, afterLeave]);
}
