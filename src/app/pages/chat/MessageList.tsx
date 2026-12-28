/**
 * @file MessageList.tsx
 * @description P1512: the scrolling message stream shared by a conversation and a thread panel.
 *
 * Scroll rules: open at the bottom; follow new messages while the reader is at the bottom or the
 * message is their own; otherwise leave the scroll alone. Once the reader is more than half a screen up, or something new
 * arrived below, a round jump-down button sits bottom right, with a count of what is new (P1554); when an
 * earlier page loads, keep the same message under the reader's eye; a hit from search scrolls to
 * its message and flashes it.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ChatMessage } from '@/app/data/chat-service';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { CountBadge, Divider, InlineError, MessagesSkeleton } from './chat-kit';
import { leadPlacement } from './lead-placement';
import { tailChange } from './round-line-left';
import { MessageRow, type MessageActions } from './MessageRow';
import { CallLineRow } from './call/CallLineRow';
import { endedCallIds, isCallSystemKind } from './call/call-line';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-game';
import { isRemovedRoundLine } from '@/app/data/call-listening-types';
import { ListeningRoundLineRow } from './call/ListeningRoundLineRow';
import { CircleEventLine } from './group/CircleEventLine';
import { useCircleEventTexts } from './group/use-circle-event-texts';
import { compareMessages, describeGrouping, dayLabel } from './chat-view-model';
import { isLocal, type useConversationMessages } from './use-conversation';
import { continuesTranscription } from './transcription-run';
import { claimPublishedCard, PUBLISHED_WAIT_MS } from './published-cards';
import { endExpiredHold, HOLD_MS, holding, keepHeld, keepPlaceAbove, movesList, offsetIn, type Held } from './jump-hold';

export type ConversationApi = ReturnType<typeof useConversationMessages>;
export type ListActions = Omit<MessageActions, 'onJumpTo' | 'lookup' | 'getLoaded' | 'version' | 'onRetry' | 'onDiscard' | 'onEdit'>;

/** Closer to the bottom than this counts as "at the bottom". */
const BOTTOM_SLOP_PX = 80;
const TOP_LOAD_PX = 60;
const FLASH_MS = 2500;
/** How many frames a jump waits for a row it just paged in to render (about half a second). */
const JUMP_WAIT_FRAMES = 30;

interface Props {
  conv: ConversationApi;
  actions: ListActions;
  viewerId: string;
  authors: Record<string, ChatAuthor>;
  label: string;
  /** From a search hit: scroll here once loaded. */
  targetId?: string | null;
  empty: ReactNode;
  /** P1857 D129: the first thing in the scrolling part, above "Load earlier" too. */
  top?: ReactNode;
  inThread?: boolean;
  /** "Load earlier messages" in a conversation, "Load earlier replies" in a thread. */
  earlierLabel?: string;
  /**
   * P1520: the viewer's own private @mirror asks and answers for this channel (rows of their mirror), shown in
   * time order among the channel's messages, marked private and without actions.
   */
  privateRows?: ChatMessage[];
  /** P1554: shown above the first message, and in place of `empty`: the mirror's greeting. */
  lead?: ReactNode;
  /** P1536: a message that is kept out of the list (a new canvas thread's root, which only carries the draft's own version). */
  hideId?: string | null;
  /** P1536: with `lead`, draw the lead right after this message instead of above all of them (an update thread: the base version card first, then the opener). */
  leadAfterId?: string | null;
  /** P1536: something drawn right under one message (a failed run's Try again sits under the owner message it belongs to). */
  trailing?: { afterId: string; node: ReactNode } | null;
  /** P1536 D7: nodes drawn right under messages, by message id (Undo under the mirror's reply; the "Undone" mark under an owner message). */
  after?: Record<string, ReactNode>;
  /** Classes the owner adds to the scrolling list (merged; P1631: the Clarify thread's tint below 1280px replaces the page background). */
  scrollerClassName?: string;
  /** P1711: a direct chat, where pressing a call line calls back. */
  direct?: boolean;
  /** P1799: what this chat is called (the other person, or the meeting), for the names of downloaded recordings. */
  chatName?: string;
}

/** P1711 / P1725: a call line or listening round line draws its own compact row; any other message draws as its row (the children). */
function CallLineOrMessage({ m, chatName, endedCalls, authors, viewerId, direct, onThread, eventText, children }: { m: ChatMessage; chatName?: string; endedCalls: ReadonlySet<string>; eventText: (body: string | null) => string | null; authors: Record<string, ChatAuthor>; viewerId: string | null; direct: boolean | undefined; onThread?: (m: ChatMessage) => void; children: ReactNode }) {
  if (isLocal(m) || m.isDeleted) return <>{children}</>;
  if (m.systemKind === 'circle_event') return <CircleEventLine id={m.id} text={eventText(m.body)} />;
  if (isListeningRoundSystemKind(m.systemKind)) {
    return (
      <ListeningRoundLineRow
        id={m.id}
        body={m.body}
        authorId={m.authorId}
        authors={authors}
        createdAt={m.createdAt}
        onOpen={() => onThread?.(m)}
      />
    );
  }
  if (!isCallSystemKind(m.systemKind)) return <>{children}</>;
  return (
    <CallLineRow
      id={m.id}
      conversationId={m.conversationId}
      body={m.body}
      authorId={m.authorId}
      authorName={m.authorId ? authors[m.authorId]?.name : null}
      nameOf={(userId) => authors[userId]?.name ?? null}
      chatName={chatName}
      endedCalls={endedCalls}
      createdAt={m.createdAt}
      viewerId={viewerId ?? ''}
      direct={direct === true}
    />
  );
}

export function MessageList({ conv, actions, viewerId, authors, label, targetId = null, empty, top, inThread = false, earlierLabel = t`Load earlier messages`, privateRows, lead, hideId = null, leadAfterId = null, trailing = null, after, scrollerClassName, direct, chatName }: Props) {
  useLanguage();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const pinnedAt = useRef(Number.POSITIVE_INFINITY); // where the list last put itself at the bottom (pin, below)
  const prev = useRef<{ first: string | null; last: string | null; height: number; ready: boolean }>({ first: null, last: null, height: 0, ready: false });
  const [newCount, setNewCount] = useState(0);
  /** More than half a screen above the bottom: the jump-down button shows. */
  const [away, setAway] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const jumpedTo = useRef<string | null>(null);
  /** P1786: bumped by every jump and by going to the bottom, so a jump still waiting for its row stops once it is superseded. */
  const jumpSeq = useRef(0);
  /** A flag, not a jumpSeq bump: StrictMode's rehearsal unmount must not end the jump the first mount started. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  /** P1631: a just-published card this list opened on before it held it (published-cards.ts). */
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  /** The message under the reader's eye and where it sits, noted when an earlier page is requested. */
  const keepPlace = useRef<{ id: string; offset: number } | null>(null);
  /** P1857 round 7 (D98): the message a jump landed on, kept there until the reader moves the list or HOLD_MS passes. */
  const held = useRef<Held | null>(null);
  const { status, messages: listed, stats, hasMore, loadingEarlier, loadEarlier, ensureLoaded, lookup, getLoaded, syncVersion, retrySend, discard, edit, reload } = conv;
  // Private rows join in time order. While earlier channel history is not loaded, private rows older than it wait,
  // so they never pile up above a gap; unconfirmed sends stay last.
  // i18n-ignore: compareMessages only orders messages, it makes no words
  const merged = useMemo(() => {
    if (!privateRows?.length) return listed;
    const locals = listed.filter(isLocal);
    const loaded = listed.filter((m) => !isLocal(m));
    const oldest = loaded[0];
    const extra = privateRows.filter((p) => !hasMore || !oldest || compareMessages(p, oldest) >= 0);
    return [...[...loaded, ...extra].sort(compareMessages), ...locals];
  }, [listed, privateRows, hasMore]);
  const messages = useMemo(() => merged.filter((m) => m.id !== hideId && (isLocal(m) || !isRemovedRoundLine(m))), [merged, hideId]);
  const eventText = useCircleEventTexts(messages);
  const placement = leadPlacement(!!lead, hasMore, leadAfterId, messages);
  const endedCalls = useMemo(() => endedCallIds(messages.filter((m): m is ChatMessage => !isLocal(m))), [messages]);
  const privateIds = useMemo(() => new Set((privateRows ?? []).map((m) => m.id)), [privateRows]);

  const pageBack = useCallback(() => {
    const el = scroller.current;
    if (el) {
      const top = el.getBoundingClientRect().top;
      const node = [...el.querySelectorAll<HTMLElement>('[data-msg]')].find((n) => n.getBoundingClientRect().bottom > top);
      if (node?.dataset.msg) keepPlace.current = { id: node.dataset.msg, offset: node.getBoundingClientRect().top - top };
    }
    return loadEarlier();
  }, [loadEarlier]);

  /** Where the reader is: following the bottom (clears the count), or far enough up for the jump-down button. */
  /** To the bottom, remembering where that is: a scroll event at or below it is this move's, not the reader's. */
  const pin = useCallback((el: HTMLDivElement) => {
    el.scrollTop = el.scrollHeight;
    pinnedAt.current = el.scrollTop;
  }, []);

  const measure = useCallback((el: HTMLDivElement) => {
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    stick.current = gap < BOTTOM_SLOP_PX && !holding(held); // review round 7: a jump near the bottom is held, not followed down
    if (stick.current) setNewCount(0);
    setAway(gap > el.clientHeight / 2);
  }, []);

  const toBottom = useCallback(() => {
    jumpSeq.current++; // P1786: going to the bottom ends any jump still waiting for its row
    held.current = null;
    const el = scroller.current;
    if (el) pin(el);
    stick.current = true;
    setNewCount(0);
    setAway(false);
  }, [pin]);

  /** Scrolls to a message and flashes it; one that is not loaded yet is paged in first, or reported. */
  const jumpTo = useCallback(
    async (id: string) => {
      const seq = ++jumpSeq.current;
      const stale = () => seq !== jumpSeq.current || !mounted.current;
      const find = () => scroller.current?.querySelector<HTMLElement>(`[data-msg="${id}"]`) ?? null;
      let node = find();
      if (!node) {
        const found = await ensureLoaded(id).catch(() => false);
        if (stale()) return;
        if (!found) {
          toast(t`That message isn't loaded, and could not be found further back.`);
          return;
        }
        // P1786: ensureLoaded's state update renders in a later task, and a due frame can run first, so look again
        // on each frame for a short while instead of once.
        for (let i = 0; i < JUMP_WAIT_FRAMES && !node; i++) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          if (stale()) return;
          node = find();
        }
      }
      if (!node) return;
      node.scrollIntoView?.({ block: 'center' });
      stick.current = false;
      // P1857 round 7's walk (D98): the cards above a message jumped to are often still loading; as they grow they pushed it out of view
      const box = scroller.current;
      held.current = box ? { id, offset: offsetIn(box, node), until: Date.now() + HOLD_MS } : null;
      setFlashId(id);
    },
    [ensureLoaded],
  );

  useEffect(() => {
    if (!flashId) return;
    const t = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(t);
  }, [flashId]);

  // Scroll behaviour after every change to the list.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || status !== 'ready') return;
    const first = messages[0]?.id ?? null;
    const last = messages[messages.length - 1]?.id ?? null;
    const p = prev.current;
    if (!p.ready) {
      if (!targetId) pin(el);
    } else if (first !== p.first && last === p.last) {
      // An earlier page went in above: put the same message back where the reader had it (the jumped-to one during a hold).
      keepPlaceAbove(el, held, keepPlace.current, p.height);
      keepPlace.current = null;
    } else if (last !== p.last) {
      if (endExpiredHold(el, held, p.height, BOTTOM_SLOP_PX)) stick.current = true;
      const change = tailChange(merged, p.last, messages[messages.length - 1], viewerId, stick.current);
      if (change === 'follow') {
        held.current = null; // review round 8: following a new message (your own send) ends a jump's hold
        // review round 12: your own send also ends a jump still paging back, which would pull your message out of view when its page came;
        // someone else's message followed at the bottom does not (the jump is what you asked for). A send is a local row: a line the app
        // posts in your name (a listening request, a call line) is not one, and must not cancel a jump the app started (call suites, round 12)
        const tail = messages[messages.length - 1];
        if (tail && isLocal(tail)) jumpSeq.current++;
        pin(el);
        stick.current = true;
      } else if (change !== 'none') {
        setNewCount((n) => Math.max(0, n + (change === 'count' ? 1 : -1)));
      }
    }
    prev.current = { first, last, height: el.scrollHeight, ready: true };
  }, [messages, merged, status, viewerId, targetId, pin]);

  // Late-loading content (attachment cards, avatars) must not leave the reader short of the bottom, and a resized
  // window re-decides the jump-down button without waiting for a scroll.
  useEffect(() => {
    const box = content.current;
    const el = scroller.current;
    if (!box || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (keepHeld(el, held)) {
        prev.current = { ...prev.current, height: el.scrollHeight }; // review round 10: the height a later message is measured against
        measure(el);
      }
      else if (stick.current) pin(el);
      else measure(el);
    });
    ro.observe(box);
    ro.observe(el);
    return () => ro.disconnect();
  }, [status, measure, pin]);

  // P1857 round 7 (D98): the reader moving the list ends a jump's hold: a wheel, a touch that drags, a press on the list itself (its
  // scrollbar) or a scroll key. A press or a key on a card's own buttons (Show all, Agree) keeps it (review round 8).
  useEffect(() => {
    const el = scroller.current;
    if (!el || status !== 'ready') return;
    const letGo = (e: Event) => {
      if (!movesList(e, el)) return;
      held.current = null;
      jumpSeq.current++; // review round 9: a jump still paging back for its message is the reader's no longer
    };
    const kinds = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;
    for (const k of kinds) el.addEventListener(k, letGo, { passive: true });
    return () => { for (const k of kinds) el.removeEventListener(k, letGo); };
  }, [status]);

  // A search hit: page back until it is loaded, scroll to it, flash it. P1631: a card a Publish just posted and this list does not hold yet is not
  // paged for (it is newer than everything loaded): the list goes to the bottom once and waits for it (published-cards.ts).
  useEffect(() => {
    if (!targetId) jumpedTo.current = null; // the same message can be asked for again (P1946)
    if (!targetId || status !== 'ready' || jumpedTo.current === targetId) return;
    jumpedTo.current = targetId;
    if (claimPublishedCard(targetId) && !getLoaded(targetId)) {
      setWaitingFor(targetId);
      toBottom();
      return;
    }
    void jumpTo(targetId);
  }, [targetId, status, jumpTo, getLoaded, toBottom]);

  // P1631: the awaited card arrived (the reveal's re-read or Realtime): jump to it unless the reader has scrolled away meanwhile. The wait ends with the
  // target (another address, or this list unmounting) and after PUBLISHED_WAIT_MS; it never reports the card as missing.
  const waiting = waitingFor !== null && waitingFor === targetId ? waitingFor : null;
  useEffect(() => {
    if (!waiting || !messages.some((m) => m.id === waiting)) return;
    setWaitingFor(null);
    if (stick.current) void jumpTo(waiting);
  }, [waiting, messages, jumpTo]);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setWaitingFor(null), PUBLISHED_WAIT_MS);
    return () => clearTimeout(t);
  }, [waiting]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    // A move to the bottom reports its scroll a frame later; content that grew meanwhile (a card loading) must not read as the
    // reader leaving the bottom. An event that finds the list where it put itself is that move's; any other is the reader's
    // (P1857 round 7's walk: Meeting chat stopped short of a new card).
    if (stick.current && Math.abs(el.scrollTop - pinnedAt.current) < 1) pin(el);
    measure(el);
    if (el.scrollTop < TOP_LOAD_PX && hasMore && !loadingEarlier) void pageBack();
  };

  // A message right under the lead (the opener is the mirror's, not the owner's) starts its own author group: it must not fold into the message above the opener.
  const grouping = useMemo(
    () => describeGrouping(messages).map((g, i) => (placement === 'after' && messages[i - 1]?.id === leadAfterId ? { ...g, compact: false } : g)),
    [messages, placement, leadAfterId],
  );

  const fullActions: MessageActions = useMemo(
    () => ({ ...actions, onEdit: edit, onRetry: (id) => void retrySend(id), onDiscard: discard, onJumpTo: (id) => void jumpTo(id), lookup, getLoaded, version: syncVersion }),
    [actions, edit, retrySend, discard, jumpTo, lookup, getLoaded, syncVersion],
  );

  if (status === 'loading') return <div className="min-h-0 flex-1 overflow-hidden"><MessagesSkeleton /></div>;
  if (status === 'error') return <div className="min-h-0 flex-1"><InlineError message={t`Could not load messages. Try again.`} onRetry={() => void reload()} /></div>;

  return (
    <div className="relative min-h-0 flex-1">
      {/* overflow-anchor is off: the browser's own scroll anchoring would double-correct the keep-my-place adjustment above. */}
      <div
        ref={scroller}
        onScroll={onScroll}
        className={cn('h-full overflow-y-auto overscroll-contain bg-background py-2 [overflow-anchor:none]', scrollerClassName)}
        data-testid="message-scroller"
      >
        <div ref={content}>
          {top}
          {hasMore && (
            <div className="flex justify-center py-1">
              <Button variant="ghost" className="min-h-10 text-muted-foreground" disabled={loadingEarlier} onClick={() => void pageBack()}>
                {loadingEarlier ? t`Loading…` : earlierLabel}
              </Button>
            </div>
          )}
          {placement === 'top' && <div data-testid="message-lead">{lead}</div>}
          {messages.length === 0 && !lead && empty != null && <div className="px-6 py-12 text-center text-sm text-muted-foreground">{empty}</div>}
          <ul role="log" aria-live="polite" aria-relevant="additions" aria-label={label} className="flex flex-col gap-0.5">
            {messages.map((m, i) => {
              const g = grouping[i] ?? { dayBreak: false, compact: false };
              return (
                <Fragment key={m.id}>
                  {g.dayBreak && (
                    <li role="presentation">
                      <Divider>{dayLabel(m.createdAt)}</Divider>
                    </li>
                  )}
                  <CallLineOrMessage m={m} chatName={chatName} endedCalls={endedCalls} eventText={eventText} authors={authors} viewerId={viewerId} direct={direct} onThread={actions.onThread}>
                  <MessageRow
                    msg={m}
                    mine={m.authorId === viewerId}
                    viewerId={viewerId}
                    author={m.authorId ? authors[m.authorId] : undefined}
                    authors={authors}
                    compact={g.compact}
                    prevMessageId={messages[i - 1]?.id}
                    continuesTranscription={continuesTranscription(messages[i - 1], m, g.dayBreak || !g.compact)}
                    highlight={flashId === m.id}
                    stat={stats.get(m.id)}
                    actions={fullActions}
                    inThread={inThread}
                    privateHere={privateIds.has(m.id)}
                  />
                  </CallLineOrMessage>
                  {trailing && m.id === trailing.afterId && (
                    <li role="presentation" data-testid="message-trailing">
                      {trailing.node}
                    </li>
                  )}
                  {after?.[m.id] && (
                    <li role="presentation" data-testid="message-after">
                      {after[m.id]}
                    </li>
                  )}
                  {placement === 'after' && m.id === leadAfterId && (
                    <li role="presentation" data-testid="message-lead">
                      {lead}
                    </li>
                  )}
                </Fragment>
              );
            })}
          </ul>
        </div>
      </div>
      {(away || newCount > 0) && (
        <Button
          variant="outline"
          size="icon"
          aria-label={newCount > 0 ? t`Jump to the newest message, ${newCount} new` : t`Jump to the newest message`}
          data-testid="jump-down"
          className="absolute bottom-3 right-3 h-11 w-11 rounded-full border-blue-200 bg-background text-blue-700 shadow-md hover:bg-blue-50 hover:text-blue-700"
          onClick={toBottom}
        >
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
          <CountBadge n={newCount} label={`${newCount} new`} className="absolute -top-2 left-1/2 -translate-x-1/2" />
        </Button>
      )}
    </div>
  );
}
