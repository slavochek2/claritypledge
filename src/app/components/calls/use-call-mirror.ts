/**
 * P1711 (founder): Clarify and New point during a call open the Mirror without leaving the call.
 * - on desktop, pressed in the open call screen, they keep the page the screen is over and add ?clarify=, so the call stays
 *   up and its side panel shows the Mirror's thread; its × (which removes ?clarify=) brings the call's chat back;
 * - on a phone they open the chat's page, so the call shrinks to its strip and the chat page's Mirror shows.
 * Only a Clarify asked for while the screen is up acts: a screen opened over an address that already names one does not
 * minimise itself, and its panel shows the Mirror only once Chat opens it, or once a press is counted (askCallMirror).
 */
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useRoomCall } from '@/app/contexts/call-context';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { HOME } from '@/app/pages/chat/chat-view-model';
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
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { pathname } = useLocation();
  const keeps = useRef(false);
  // Only over the chats pages, which show ?clarify= themselves: over any other page the Mirror would be nowhere once the
  // call is minimised (review round 2: Gemini 4, Opus 1), so those still open the chat's page.
  keeps.current = !!call?.screenOpen && isDesktop && (pathname === HOME || pathname.startsWith(`${HOME}/`));
  return keeps;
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
}

export function useCallMirror({ isDesktop, chatOpen, openPanel, minimise }: Panel): CallMirror | null {
  const chat = useContext(ChatContext);
  const { clarifyRoot, closeClarify } = useClarifyPanel();
  const mirror = chat?.chats.find((c) => c.kind === 'mirror');
  // Only on the page the screen opened over: a Clarify pressed in the call keeps that address, so the call stays up (founder
  // UAT, 2026-11-28: the call shrank when the screen sat over the chats list or another page). Any other page changes the
  // path, which minimises the call anyway. A `clarify` left in the address when the screen opens is not taken for a new
  // one: only a change, or a press counted above, is.
  const { pathname } = useLocation();
  const openedOn = useRef(pathname);
  const asked = pathname === openedOn.current ? clarifyRoot : null;
  const ask = useSyncExternalStore(subscribeAsks, () => asks);
  const last = useRef({ asked, isDesktop, ask });
  // A Clarify asked for before its Mirror is in the chats list (the first Clarify creates the Mirror chat) waits for it,
  // rather than being used up with nothing to show (review round 111, Gemini 1).
  const waiting = useRef(false);
  useEffect(() => {
    const before = last.current;
    const changed = before.asked !== asked || before.ask !== ask;
    if (!changed && before.isDesktop === isDesktop && !(waiting.current && mirror)) return;
    last.current = { asked, isDesktop, ask };
    if (changed) waiting.current = !!asked;
    if (!asked || !mirror) return;
    if (waiting.current) {
      waiting.current = false;
      if (isDesktop) openPanel();
      else minimise();
      return;
    }
    // A window narrowed past desktop while the panel shows the Mirror would hide it behind the screen, so the call shrinks
    // then too (review round 108, Gemini 5); with the panel closed nothing was showing it (round 109, Gemini 2).
    if (before.isDesktop && !isDesktop && chatOpen) minimise();
  }, [asked, ask, isDesktop, chatOpen, mirror, openPanel, minimise]);
  // The call's Chat closing the panel over the Mirror closes the Mirror too: left in the address, Chat would reopen on it and
  // the same Clarify pressed again would change nothing (review round 108, Gemini 4). A Clarify still waiting for its Mirror is
  // closed too, so the Mirror arriving later does not reopen the panel the person just closed (review round 112, Gemini 2).
  const wasOpen = useRef(chatOpen);
  useEffect(() => {
    const closed = wasOpen.current && !chatOpen;
    wasOpen.current = chatOpen;
    if (!closed || !asked || !isDesktop || !(mirror || waiting.current)) return;
    waiting.current = false;
    closeClarify();
  }, [chatOpen, asked, mirror, isDesktop, closeClarify]);
  return mirror && asked && isDesktop ? { summary: mirror, rootId: asked, close: closeClarify } : null;
}
