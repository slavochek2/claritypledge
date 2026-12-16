/**
 * P1711 (founder): Clarify and New point during a call open the Mirror without leaving the call. They keep the page the
 * screen is over and add ?clarify=; the call's chat shows the Mirror's thread in its "Your Mirror" tab, and closing it
 * (which removes ?clarify=) brings the call's chat back.
 * Only a Clarify asked for while the screen is up acts: a screen opened over an address that already names one shows the
 * Mirror only once Chat opens it, or once a press is counted (askCallMirror).
 */
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useRoomCall } from '@/app/contexts/call-context';
import { chatPath } from '@/app/pages/chat/chat-view-model';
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

/** A Clarify pressed while the call screen is up keeps the page it is on, so the call stays up and its chat shows the
 *  Mirror (P1857, D12: at every width and in every kind of call; changing the page would shrink the call). With the call
 *  minimised the chat's page opens. Read once at the press. */
export function useClarifyKeepsCall(): { current: boolean } {
  const call = useRoomCall();
  const keeps = useRef(false);
  keeps.current = Boolean(call?.screenOpen);
  return keeps;
}

export interface CallMirror {
  summary: ChatSummary;
  rootId: string;
  close: () => void;
}

export type ChatTab = 'chat' | 'mirror';

/** The Mirror asked for in this call, and which of the chat's two tabs is up (P1857, D12). */
export function useCallMirror({ chatOpen, openPanel }: { chatOpen: boolean; openPanel: () => void }) {
  const chat = useContext(ChatContext);
  const { clarifyRoot, closeClarify } = useClarifyPanel();
  const [tab, setTab] = useState<ChatTab>(clarifyRoot ? 'mirror' : 'chat');
  const summary = chat?.chats.find((c) => c.kind === 'mirror');
  const { pathname } = useLocation();
  const openedOn = useRef(pathname);
  // P1846: the call's own chat counts too: a new meeting opens the screen first and then moves to that chat under it (P1820).
  const call = useRoomCall();
  const ownId = call?.conversationId ?? call?.lastConversationId;
  const overCall = pathname === openedOn.current || (!!ownId && pathname === chatPath(ownId));
  const asked = overCall ? clarifyRoot : null;
  const ask = useSyncExternalStore(subscribeAsks, () => asks);
  const last = useRef({ asked, ask });
  const waiting = useRef(false);
  useEffect(() => {
    const before = last.current;
    const changed = before.asked !== asked || before.ask !== ask;
    last.current = { asked, ask };
    if (changed) waiting.current = !!asked;
    if (changed && !asked && before.asked) setTab('chat');
    if (!asked || !summary || !waiting.current) return;
    waiting.current = false;
    setTab('mirror');
    openPanel();
  }, [asked, ask, summary, openPanel]);
  const wasOpen = useRef(chatOpen);
  useEffect(() => {
    const closed = wasOpen.current && !chatOpen;
    wasOpen.current = chatOpen;
    if (!closed) return;
    setTab('chat');
    if (!asked || !(summary || waiting.current)) return;
    waiting.current = false;
    closeClarify();
  }, [chatOpen, asked, summary, closeClarify]);
  const mirror: CallMirror | null = summary && asked ? { summary, rootId: asked, close: closeClarify } : null;
  return { mirror, tab, setTab };
}
