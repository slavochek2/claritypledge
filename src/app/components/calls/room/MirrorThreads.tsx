/**
 * @file MirrorThreads.tsx
 * @description P1857 D70: the list in the call's "Your Mirror" tab: the Clarifies of this call, newest at the bottom, and
 * the older ones folded under one line, "Earlier (n)". Nothing is written here (D31, D71: a message belongs to one Clarify);
 * pressing one, or Reply, opens it in this tab. `intro` explains Clarify while this call has none.
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { countClarifiesBefore } from '@/app/data/clarify-thread-read';
import { ClarifyCountsScope } from '@/app/pages/chat/ClarifyCountsScope';
import { MessageList, type ConversationApi } from '@/app/pages/chat/MessageList';
import { useChat } from '@/app/pages/chat/chat-state';
import { useRestoreMirrorStatuses } from '@/app/pages/chat/mirror-state';
import { isLocal, useConversationMessages, type Row } from '@/app/pages/chat/use-conversation';
import { useConversationRead } from '@/app/pages/chat/use-conversation-read';
import { useMessageActions } from '@/app/pages/chat/use-message-actions';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import type { CallMirror } from '../use-call-mirror';

const isClarify = (m: Row) => !isLocal(m) && m.kind === 'clarify' && !m.isDeleted;
/** The server writes one shape of time and the call's start may come in another, so they are compared as times. */
const madeSince = (m: Row, since: string) => Date.parse(m.createdAt) >= Date.parse(since);

/** null while it is not known (or could not be read): the line then says "Earlier" alone. */
function useEarlierCount(conversationId: string, since: string): number | null {
  const [count, setCount] = useState<{ key: string; n: number } | null>(null);
  const key = `${conversationId}|${since}`;
  useEffect(() => {
    let alive = true;
    countClarifiesBefore(conversationId, since).then((n) => { if (alive) setCount({ key, n }); }, () => undefined);
    return () => { alive = false; };
  }, [conversationId, since, key]);
  return count?.key === key ? count.n : null;
}

/** D70: a press anywhere on a Clarify goes inside, not only on its replies line (which stays the keyboard's way in). */
function openPressed(e: MouseEvent<HTMLElement>, onOpen: (rootId: string) => void) {
  const on = e.target as HTMLElement;
  const row = on.closest<HTMLElement>('[data-msg]');
  if (!row?.dataset.msg || on.closest('button,a,input,textarea,[role="menu"],[role="toolbar"]') || window.getSelection()?.toString()) return;
  onOpen(row.dataset.msg);
}

/** Reads one page after another while `more` is wanted: each page once, so a page that failed is not asked for again by
 *  itself (`stuck`: the list then shows its own "Load earlier"). Nothing is read while the tab is not on screen. */
function useReadOn(conv: ConversationApi, more: boolean, visible: boolean): boolean {
  const { messages, loadingEarlier, loadEarlier, status } = conv;
  const from = messages[0]?.id ?? null;
  const [askedFrom, setAskedFrom] = useState<string | null>(null);
  const wanted = status === 'ready' && more && from !== null && !loadingEarlier;
  const asked = askedFrom === from;
  useEffect(() => {
    if (!wanted || !visible || asked) return;
    setAskedFrom(from);
    void loadEarlier();
  }, [wanted, visible, asked, from, loadEarlier]);
  return wanted && asked;
}

/** This call's Clarifies, with the older ones while "Earlier" is open. */
function useClarifyList(conv: ConversationApi, since: string, earlierOpen: boolean, visible: boolean) {
  const { messages, hasMore } = conv;
  const split = useMemo(() => {
    const clarifies = messages.filter(isClarify);
    const here = clarifies.filter((m) => madeSince(m, since));
    return { clarifies, here, older: clarifies.length - here.length };
  }, [messages, since]);
  const oldest = messages[0];
  // The Mirror holds other messages too: read on until all of this call's Clarifies are in and, once "Earlier" is opened,
  // until it has something to show.
  const more = hasMore && oldest !== undefined && (madeSince(oldest, since) || (earlierOpen && split.older === 0));
  const stuck = useReadOn(conv, more, visible);
  const list = useMemo(() => ({ ...conv, messages: earlierOpen ? split.clarifies : split.here, hasMore: (earlierOpen || stuck) && hasMore }), [conv, split, hasMore, earlierOpen, stuck]);
  return { none: split.here.length === 0, older: split.older, list };
}

function EarlierLine({ count, open, onToggle }: { count: number | null; open: boolean; onToggle: () => void }) {
  useLanguage();
  return (
    <button type="button" data-testid="mirror-earlier" aria-expanded={open} onClick={onToggle} className="flex min-h-10 shrink-0 items-center gap-1 border-b px-4 text-left text-sm font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      {LISTENING_GAME_UI.earlierClarifies(count)}<ChevronDown className={cn('h-4 w-4', open && 'rotate-180')} aria-hidden="true" />
    </button>
  );
}

export function MirrorThreads({ summary, mirror, visible, intro, above, top }: {
  summary: ChatSummary;
  mirror: CallMirror;
  /** On screen: a hidden tab marks nothing as read. */
  visible: boolean;
  /** Shown while this call has no Clarify; `centred` when nothing else is. */
  intro: (centred: boolean) => ReactNode;
  /** A phone with nobody transcribing: what to start, over the list. */
  above: ReactNode;
  /** D129: the first thing in the list, scrolling with it. */
  top: ReactNode;
}) {
  useLanguage();
  const { userId, authors } = useChat();
  const { conversationId } = summary;
  const { since, earlierOpen, setEarlierOpen, open: onOpen } = mirror;
  const conv = useConversationMessages({ conversationId, withThreads: true });
  useRestoreMirrorStatuses(conv.server, userId);
  useConversationRead(summary, conv, visible);
  const open = useCallback((m: ChatMessage) => onOpen(m.threadRootId ?? m.id), [onOpen]);
  const { actions, dialogs } = useMessageActions({ summary, conv, onReply: open, onThread: open });
  const counted = useEarlierCount(conversationId, since);
  const { list, none, older } = useClarifyList(conv, since, earlierOpen, visible);
  const earlier = counted ?? (older > 0 ? older : null);
  const showsList = conv.status !== 'ready' || list.messages.length > 0 || list.hasMore;
  return (
    <ClarifyCountsScope conversationId={conversationId} enabled>
      {earlier !== null && earlier > 0 && <EarlierLine count={counted} open={earlierOpen} onToggle={() => setEarlierOpen(!earlierOpen)} />}
      {!none && above}
      {showsList && (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- each row's replies line is the keyboard's way in
        <div data-testid="call-mirror-threads" onClick={(e) => openPressed(e, onOpen)} className="flex min-h-0 flex-1 flex-col [&_[data-msg]]:cursor-pointer">
          <MessageList conv={list} actions={actions} viewerId={userId} authors={authors} label={CALL_SCREEN_COPY.yourMirror} empty={null} top={top} />
        </div>
      )}
      {conv.status === 'ready' && none && intro(!showsList)}
      {dialogs}
    </ClarifyCountsScope>
  );
}
