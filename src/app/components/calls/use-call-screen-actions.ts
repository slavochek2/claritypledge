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
  /** Closed because something else opens: focus stays where the person pressed. */
  hide: () => void;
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
  const hide = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((o) => !o), []);
  return { open: shown, list, toggle, close, hide };
}

let latestActiveCallConvId: string | null = null;

export function useBoundedCallLeave(
  ctx: CallContextValue,
  originConvId: string,
  listening: ReturnType<typeof useCallListeningWiring>['listening'],
  /** P1777 D3: a Leave keeps the screen with Rejoin. A one-on-one's End call ends it for both, so none shows (P1920). */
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
