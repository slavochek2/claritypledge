/**
 * P1711 (founder): Clarify and New point during a call open the Mirror without leaving the call.
 * - on desktop, pressed in the open call screen, they keep the page the screen is over and add ?clarify=, so the call stays
 *   up and its side panel shows the Mirror's thread; its × (which removes ?clarify=) brings the call's chat back;
 * - on a phone they open the chat's page, so the call shrinks to its strip and the chat page's Mirror shows.
 * - a guest's call screen never closes (P1809 D11): they always open in its panel, a phone's drawer included.
 * Only a Clarify asked for while the screen is up acts: a screen opened over an address that already names one does not
 * minimise itself, and its panel shows the Mirror only once Chat opens it, or once a press is counted (askCallMirror).
 */
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { guestStaysInCall, useRoomCall } from '@/app/contexts/call-context';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { chatPath, HOME } from '@/app/pages/chat/chat-view-model';
import type { ChatSummary } from '@/app/data/chat-service';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { useClarifyPanel } from '@/app/pages/chat/use-clarify-panel';

/** Counts Clarify presses made from inside the call screen. A press on the same recording asks for the same thread, so the
 *  address does not change, and the panel would never open for it (founder UAT, 2026-11-28: "sometimes I leave the call").
 *  Each press counts as a new ask. */
let asks = 0;
const askListeners = new Set<() => void>();
export function askCallMirror(): void {
  asks += 1;
  askListeners.forEach((l) => l());
}
function subscribeAsks(l: () => void): () => void {
  askListeners.add(l);
  return () => { askListeners.delete(l); };
}

/** P1711 (founder UAT, 2026-11-28): a Clarify pressed in the open call screen on a wide window keeps the page it is on, so
 *  the call stays up and its side panel shows the Mirror; changing the page would shrink the call. On a phone, with the
 *  call minimised, or over a page that is not a chats page, the chat's page opens as before. Read once at the press. */
export function useClarifyKeepsCall(): { current: boolean } {
  const call = useRoomCall();
  const chat = useContext(ChatContext);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { pathname } = useLocation();
  const keeps = useRef(false);
  const isEventCall = Boolean(
    call?.conversationId && chat?.chats.some((c) => c.conversationId === call.conversationId && c.kind === 'event'),
  );
  // Event calls keep the call screen up on desktop AND mobile (mobile opens Mirror in the bottom drawer below the pair tiles).
  // Direct and group calls keep P1711's rule: desktop over /chats only.
  keeps.current = Boolean(
    call?.screenOpen &&
      (isEventCall || guestStaysInCall(call) || (isDesktop && (pathname === HOME || pathname.startsWith(`${HOME}/`)))),
  );
  return keeps;
}

/** P1846: the page a Clarify on a message opens the Mirror on. On a phone the call shrinks to show the page, so that page must be the chat's own. */
export function useMessageClarifyPage(conversationId: string): string {
  const call = useRoomCall();
  const keeps = useClarifyKeepsCall();
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { pathname } = useLocation();
  return call?.screenOpen && !isDesktop && !keeps.current ? chatPath(conversationId) : pathname;
}

export interface CallMirror {
  summary: ChatSummary;
  rootId: string;
  close: () => void;
}

interface Panel {
  isDesktop: boolean;
  chatOpen: boolean;
  openPanel: () => void;
  minimise: () => void;
  /** P1725: event calls (and a guest's, P1809 D11) open Clarify inside the mobile bottom drawer while keeping pair tiles visible. */
  keepInCallOnMobile?: boolean;
}

export function useCallMirror({ isDesktop, chatOpen, openPanel, minimise, keepInCallOnMobile = false }: Panel): CallMirror | null {
  const chat = useContext(ChatContext);
  const { clarifyRoot, closeClarify } = useClarifyPanel();
  const mirror = chat?.chats.find((c) => c.kind === 'mirror');
  const { pathname } = useLocation();
  const openedOn = useRef(pathname);
  // P1846: the call's own chat counts too: a new meeting opens the screen first and then moves to that chat under it (P1820).
  const call = useRoomCall();
  const ownId = call?.conversationId ?? call?.lastConversationId;
  const overCall = pathname === openedOn.current || (!!ownId && pathname === chatPath(ownId));
  const asked = overCall ? clarifyRoot : null;
  const ask = useSyncExternalStore(subscribeAsks, () => asks);
  const canStayInCall = isDesktop || keepInCallOnMobile;
  const last = useRef({ asked, canStayInCall, ask });
  const waiting = useRef(false);
  useEffect(() => {
    const before = last.current;
    const changed = before.asked !== asked || before.ask !== ask;
    if (!changed && before.canStayInCall === canStayInCall && !(waiting.current && mirror)) return;
    last.current = { asked, canStayInCall, ask };
    if (changed) waiting.current = !!asked;
    if (!asked || !mirror) return;
    if (waiting.current) {
      waiting.current = false;
      if (canStayInCall) openPanel();
      else minimise();
      return;
    }
    if (before.canStayInCall && !canStayInCall && chatOpen) minimise();
  }, [asked, ask, canStayInCall, chatOpen, mirror, openPanel, minimise]);
  const wasOpen = useRef(chatOpen);
  useEffect(() => {
    const closed = wasOpen.current && !chatOpen;
    wasOpen.current = chatOpen;
    if (!closed || !asked || !canStayInCall || !(mirror || waiting.current)) return;
    waiting.current = false;
    closeClarify();
  }, [chatOpen, asked, mirror, canStayInCall, closeClarify]);
  return mirror && asked && canStayInCall ? { summary: mirror, rootId: asked, close: closeClarify } : null;
}
