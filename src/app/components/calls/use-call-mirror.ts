/**
 * P1711 (founder): Clarify and New point during a call open the Mirror without leaving the call. They keep the page the
 * screen is over and add ?clarify=; the call's chat shows the Mirror's thread in its "Your Mirror" tab. P1857 D57: the tab
 * holds the Mirror chat itself, so the open thread is kept here, not only in the address: switching tabs, opening People
 * and closing the panel keep it (closing the panel removes ?clarify= all the same), and its one way back leads to the list.
 * Only a Clarify asked for while the screen is up acts: a screen opened over an address that already names one shows the
 * Mirror only once Chat opens it, or once a press is counted (askCallMirror).
 */
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
  /** The Mirror chat; null until the person has one. */
  summary: ChatSummary | null;
  /** The thread open in the tab; null: the list. */
  rootId: string | null;
  open: (rootId: string) => void;
  /** Back to the list. */
  back: () => void;
  /** D70: when this call started, by the server's clock (an ISO time): the list shows the Clarifies made since. */
  since: string;
  /** "Earlier" is open: closed again for each call. */
  earlierOpen: boolean;
  setEarlierOpen: (open: boolean) => void;
}

/** Until the server's start time is known, the moment this screen opened; after the call its last known start stays. */
function useCallStart(chatId: string | null | undefined, startedAt: string | undefined) {
  // Another chat's call starts its own count, so the last call's start never stands in for it.
  const start = useRef({ chatId, at: new Date().toISOString() });
  if (startedAt || (chatId && start.current.chatId && start.current.chatId !== chatId)) start.current = { chatId, at: startedAt ?? new Date().toISOString() };
  else if (chatId) start.current.chatId = chatId;
  const since = start.current.at;
  const [openFor, setOpenFor] = useState<{ chatId: typeof chatId; startedAt?: string } | null>(null);
  const setEarlierOpen = useCallback((open: boolean) => setOpenFor(open ? { chatId, startedAt } : null), [chatId, startedAt]);
  // The start becoming known keeps an opened "Earlier" open; another call closes it.
  const same = openFor !== null && openFor.chatId === chatId && (!openFor.startedAt || !startedAt || openFor.startedAt === startedAt);
  return { since, earlierOpen: same, setEarlierOpen };
}

export type ChatTab = 'chat' | 'mirror';

/** The Mirror asked for in this call, and which of the chat's two tabs is up (P1857, D12). */
export function useCallMirror({ chatOpen, openPanel }: { chatOpen: boolean; openPanel: () => void }) {
  const chat = useContext(ChatContext);
  const { clarifyRoot, closeClarify } = useClarifyPanel();
  const [tab, setTab] = useState<ChatTab>(clarifyRoot ? 'mirror' : 'chat');
  const summary = chat?.chats.find((c) => c.kind === 'mirror') ?? null;
  const { pathname } = useLocation();
  const openedOn = useRef(pathname);
  // P1846: the call's own chat counts too: a new meeting opens the screen first and then moves to that chat under it (P1820).
  const call = useRoomCall();
  const ownId = call?.conversationId ?? call?.lastConversationId;
  const overCall = pathname === openedOn.current || (!!ownId && pathname === chatPath(ownId));
  const asked = overCall ? clarifyRoot : null;
  const ask = useSyncExternalStore(subscribeAsks, () => asks);
  const [openRoot, setOpenRoot] = useState<string | null>(asked);
  const last = useRef({ asked, ask });
  const waiting = useRef(false);
  // The panel closing takes the Clarify out of the address; the thread stays for when it opens again.
  const keep = useRef(false);
  useEffect(() => {
    const before = last.current;
    const changed = before.asked !== asked || before.ask !== ask;
    last.current = { asked, ask };
    if (changed) waiting.current = !!asked;
    // The address left by the browser's Back closes the thread it named.
    if (changed && !asked && before.asked && !keep.current) setOpenRoot((open) => (open === before.asked ? null : open));
    if (changed) keep.current = false;
    if (!asked || !summary || !waiting.current) return;
    waiting.current = false;
    setOpenRoot(asked);
    setTab('mirror');
    openPanel();
  }, [asked, ask, summary, openPanel]);
  const wasOpen = useRef(chatOpen);
  useEffect(() => {
    const closed = wasOpen.current && !chatOpen;
    wasOpen.current = chatOpen;
    if (!closed || !asked || !(summary || waiting.current)) return;
    waiting.current = false;
    keep.current = true;
    closeClarify();
  }, [chatOpen, asked, summary, closeClarify]);
  const back = useCallback(() => {
    setOpenRoot(null);
    if (asked) closeClarify();
  }, [asked, closeClarify]);
  const showChat = useCallback(() => setTab('chat'), []);
  const start = useCallStart(ownId, ownId ? call?.running?.get(ownId)?.startedAt : undefined);
  const mirror: CallMirror = { summary, rootId: summary ? openRoot : null, open: setOpenRoot, back, ...start };
  return { mirror, tab, setTab, showChat };
}
