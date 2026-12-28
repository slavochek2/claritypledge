/**
 * @file MessageRow.tsx
 * @description P1512: one message — avatar, name, time, body — with its actions.
 *
 * Actions are reachable four ways: a hover toolbar (desktop pointers), a tap that shows the toolbar
 * under the message (touch), the ⋯ button on that toolbar, and a right-click or long press that opens
 * the full list at the pointer. The toolbar carries Reply, Forward, Thread and Clarify; ⋯ holds only
 * what the toolbar does not (Edit, Delete: your own messages), so nothing is offered twice. Mark as
 * unread is not here: it marks the whole chat, so it lives on the chat (list row, header menu).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { UnlinkedAuthorMark } from './MessageRowPlaceholders';
import { ForwardedBody, QuoteBlock, TranscriptionMark } from './MessageParts';
import { MessageToolbar } from './MessageToolbar';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageReactions } from './MessageReactions';
import { buildMenuItems } from './message-menu-items';
import { allMarkable, editToSend, storedFromMessage } from './mention-text';
import { editableWords, editErrorText } from './call/call-request';
import { useMessageReactions } from './use-message-reactions';
import { cn } from '@/lib/utils';
import type { ChatMessage, ThreadStats } from '@/app/data/chat-service';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { RepliesLink } from './RepliesLink';
import { TranscriptRootContent } from './TranscriptRootContent';
import { MessageHeader, PrivateLine, SendFailedNote } from './MessageRowLines';
import { VoiceBubble } from './VoiceBubble';
import { MessageWords } from './MessageWords';
import { EditableContent } from './MessageContent';
import { FOCUS_RING, PersonMark, PopMenu, MirrorMark } from './chat-kit';
import { OpenSupport } from '@/app/components/support/open-support';
import { DESKTOP_HOVER_QUERY, useDismiss, useMediaQuery } from './chat-hooks';
import { useChat } from './chat-state';
import { isLocal, type LocalMessage, type Row } from './use-conversation';
import { MARK_COLUMN, ROW_FRAME, ROW_SPACE } from './chat-look';
import { messageTime, mirrorName, mirrorRole } from './chat-view-model';
import { MirrorReplyState } from './MirrorReplyState';
import { MessageAttachment } from './MessageAttachment';
import { profilePath } from '@/lib/profile-path';

/** A finger resting this long on a message opens its menu; drifting further than LONG_PRESS_DRIFT_PX is a scroll. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_DRIFT_PX = 10;
const INTERACTIVE = 'button,a,input,textarea,label,[role="menu"],[role="toolbar"]';
const IGNORE_OPEN_MS = 700;
const TRANSCRIPT_OPEN = '[data-testid="transcript-open"]';

/** P1624: the session a row should show as a transcript row, if any. */
function transcriptRootOf(server: ChatMessage | null, inThread: boolean, draft: string | null, actions: MessageActions) {
  if (inThread || draft !== null || !actions.onThread || !server || server.isDeleted) return null;
  return server.sessionRoot ?? null;
}

const rowTime = (local: LocalMessage | null, createdAt: string): string => {
  if (!local) return messageTime(createdAt);
  return local.failed ? '' : t`Sending…`;
};

export interface MessageActions {
  onReply: (m: ChatMessage) => void;
  /** Absent inside the thread panel itself (every chat has threads, P1546). */
  onThread?: (m: ChatMessage) => void;
  onForward: (m: ChatMessage) => void;
  /** Absent inside the mirror itself. */
  onClarify?: (m: ChatMessage) => void;
  onMarkUnread: () => void;
  /** P1763: opens the Report form for a message. Absent where Report is not offered. */
  onReport?: (m: ChatMessage) => void;
  onEdit: (id: string, body: string) => Promise<void>;
  onDelete: (m: ChatMessage) => void;
  onRetry: (localId: string) => void;
  onDiscard: (localId: string) => void;
  onJumpTo: (messageId: string) => void;
  lookup: (id: string) => Promise<ChatMessage | null>;
  /** A message that is loaded right now (always current), if it is. */
  getLoaded: (id: string) => ChatMessage | undefined;
  /** Bumps on every edit, delete and resync, so things read once (a quote's source) read again. */
  version: number;
}

/** P1521: a message that tags the viewer: a light tint, kept under the pointer. */
const tagTint = (msg: Row, mine: boolean, viewerId: string | null) =>
  !mine && msg.mentions?.some((m) => m.id === viewerId) && 'bg-blue-50/70 [@media(hover:hover)]:hover:bg-blue-50';

interface Props {
  msg: Row;
  mine: boolean;
  viewerId: string;
  author: ChatAuthor | undefined;
  authors: Record<string, ChatAuthor>;
  compact: boolean;
  /** The id of the message rendered directly above this one: the mirror's answer to it needs no quote. */
  prevMessageId?: string;
  /** The message before is a transcription by the same author: the run already carries its "Transcribed" pill. */
  continuesTranscription?: boolean;
  highlight: boolean;
  stat?: ThreadStats;
  actions: MessageActions;
  /** The mirror shows clarified copies without a Clarify action of their own. */
  inThread?: boolean;
  /**
   * P1520: a row of the viewer's own mirror shown inside a channel (a private @mirror ask, or the answer
   * to it). Only the viewer can see it; it takes no actions there, since it is not a message of the channel.
   */
  privateHere?: boolean;
}

function menuReactionsOf(rx: ReturnType<typeof useMessageReactions>, viewerId: string) {
  return rx.enabled ? { mine: new Set(rx.reactions.filter((r) => r.profileId === viewerId).map((r) => r.emoji)), onPick: rx.toggle } : undefined;
}

/** Opens the edit box with the message's words (its tags kept as tokens, P1521), and no error left from an earlier try. */
function clearThen(setError: (e: null) => void, setDraft: (b: string) => void, server: ChatMessage | null) {
  return (b: string) => { setError(null); setDraft(editableWords(server, storedFromMessage(b, server?.mentions))); };
}

export function MessageRow({ msg, mine, viewerId, author, authors, compact, prevMessageId, continuesTranscription, highlight, stat, actions, inThread = false, privateHere = false }: Props) {
  useLanguage();
  const local = isLocal(msg) ? msg : null;
  const server: ChatMessage | null = local ? null : msg;
  const live = !!server && !server.isDeleted;
  const agent = server?.kind === 'agent';
  /** A reply, or a private @mirror ask: never copied anywhere (the server refuses it too). */
  const ownerOnly = agent || !!server?.contextConversationId;
  // P1576: a voice note has no words to edit, forward or clarify (each would make an empty message).
  const voiceNote = server?.audio ? server : null;
  const [selected, setSelected] = useState(false);
  // The one menu, at the pointer (right-click, long press) or under the ⋯ button.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const pressed = useRef(false);
  /** P1624: until this moment a click on the transcript row only ends a long press or dismisses the menu, so it opens nothing. A time, so it cannot stay set. */
  const ignoreOpenUntil = useRef(0);

  const desktopHover = useMediaQuery(DESKTOP_HOVER_QUERY);
  const { chats, status: chatsStatus } = useChat();
  const mirrorChat = chats.find((c) => c.kind === 'mirror');
  const mirror = mirrorName(mirrorChat);
  /** The mirror as the author of its own replies: its name, else "Your mirror". */
  const mirrorDisplay = mirrorChat?.title ?? mirrorRole();
  // In the mirror itself, an ask made in a channel says where it was asked.
  const askedIn = !privateHere && server?.contextConversationId ? chats.find((c) => c.conversationId === server.contextConversationId) : undefined;

  useDismiss(() => setSelected(false), selected, [row]);
  // The inline toolbar goes away when the reader scrolls on (any scroll container, hence capture).
  useEffect(() => {
    if (!selected) return;
    // The toolbar itself adds height, and a list pinned to the bottom scrolls to follow it: that is not the reader scrolling on (P1652).
    const openedAt = performance.now();
    const close = (e: Event) => {
      const el = e.target instanceof Element ? e.target : null;
      const pinned = !!el && el.scrollHeight > el.clientHeight && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (pinned && performance.now() - openedAt < 300) return;
      setSelected(false);
    };
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [selected]);
  useEffect(
    () => () => {
      if (press.current) window.clearTimeout(press.current.timer);
    },
    [],
  );

  const endPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  // Every action once, in one list (message-menu-items.ts): right-click, ⋯ and long press open it; the toolbar carries only Clarify and ⋯.
  // P1652: reactions take the message's ACTUAL chat (never the mirror; a private mirror row is a mirror row), and never a private row or an unsent one.
  // Not before the chats have loaded: until then the mirror chat is unknown, and a mirror row must never get a control or a read.
  const rx = useMessageReactions(server?.id, chatsStatus === 'ready' && live && !privateHere && server?.conversationId !== mirrorChat?.conversationId, viewerId);
  const items = buildMenuItems({ server, live, privateHere, agent, mine, viewerId, ownerOnly, mirrorChat, voiceNote: !!voiceNote, actions, startEdit: clearThen(setEditError, setDraft, server) });
  // The reactions strip on top of the menu: the React picker's emoji, the viewer's own marked.
  const menuReactions = menuReactionsOf(rx, viewerId);

  const save = async () => {
    if (!server || draft === null) return;
    const next = draft.trim();
    if (next === editableWords(server, storedFromMessage(server.body ?? '', server.mentions)).trim()) {   // same words and same tags: nothing to save
      setDraft(null);
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      await actions.onEdit(server.id, editToSend(next, !!server.mentions?.length, undefined, allMarkable(server.body ?? '', server.mentions)));
      setDraft(null);
    } catch (e) {
      setEditError(editErrorText(e));
    } finally {
      setSaving(false);
    }
  };

  // P1592: a thread's root (a round's, or the event's "Outside rounds") is a system post: its body is a title, shown alone (no avatar, no author line).
  const system = !!server?.systemKind;
  const showHeader = !compact && !system;
  // P1624: in the message list a session root is a transcript row. In the thread panel it stays the panel's title.
  const transcriptRoot = transcriptRootOf(server, inThread, draft, actions);
  const toolbar =
    server && live && draft === null && !privateHere ? (
      <MessageToolbar
        message={server}
        selected={selected}
        clarifiable={items.some((i) => i.key === 'clarify')}
        mirror={mirror}
        actions={actions}
        hasMenu={items.length > 0}
        hasReactions={!!menuReactions}
        onDone={() => setSelected(false)}
        onMore={(at) => { setSelected(false); setMenuAt(at); }}
      />
    ) : null;

  const authorId = msg.authorId;
  const { missingAuthors } = useChat();
  const authorPending = !!authorId && !author && !missingAuthors.has(authorId);
  const time = rowTime(local, msg.createdAt);

  const noteEl = msg.body && <MessageWords msg={msg} server={server} live={live} mine={mine} system={system} agent={agent} />;
  return (
    <li ref={row} data-msg={msg.id} data-testid="message">
      {/* Right-click and long press are pointer shortcuts only: every item they offer is also reachable by keyboard, on the toolbar or in its ⋯ menu. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        data-selected={selected || undefined}
        onContextMenu={
          items.length
            ? (e) => {
                e.preventDefault();
                setSelected(false);
                setMenuAt({ x: e.clientX, y: e.clientY });
              }
            : undefined
        }
        className={cn(
          ROW_FRAME,
          'group [@media(hover:hover)]:hover:bg-muted/60',
          compact ? 'py-0.5' : ROW_SPACE,
          tagTint(msg, mine, viewerId),
          selected && 'bg-muted/60',
          highlight && 'bg-blue-50 [@media(hover:hover)]:hover:bg-blue-50',
        )}
        onTouchStart={
          items.length
            ? (e) => {
                const t = e.touches[0];
                const target = e.target as HTMLElement;
                if (!t || (target.closest(INTERACTIVE) && !target.closest(TRANSCRIPT_OPEN))) return;
                endPress();
                const at = { x: t.clientX, y: t.clientY };
                press.current = {
                  ...at,
                  timer: window.setTimeout(() => {
                    pressed.current = true;
                    press.current = null;
                    setMenuAt(at);
                  }, LONG_PRESS_MS),
                };
              }
            : undefined
        }
        onPointerDownCapture={() => {
          // The menu has no backdrop: a press that dismisses it ends like a long press, however long it is held, and opens nothing.
          pressed.current = !!menuAt;
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (press.current && t && Math.hypot(t.clientX - press.current.x, t.clientY - press.current.y) > LONG_PRESS_DRIFT_PX) endPress();
        }}
        onTouchEnd={endPress}
        onTouchCancel={endPress}
        onPointerUp={(e) => {
          if (pressed.current) {
            pressed.current = false;
            ignoreOpenUntil.current = Date.now() + IGNORE_OPEN_MS;
            return;
          }
          // A tap selects and shows the toolbar in line, under the message (touch has no hover, and a
          // narrow window has no room to float it); a wide mouse already has the hover toolbar.
          if ((e.pointerType !== 'mouse' || !desktopHover) && items.length && !(e.target as HTMLElement).closest(INTERACTIVE)) setSelected((s) => !s);
        }}
      >
        {!system && <div className={MARK_COLUMN}>
          {showHeader && agent && <MirrorMark size="md" />}
          {showHeader && !agent &&
            (authorId && author?.slug ? (
              <Link to={profilePath(author.slug)} aria-label={t`Open ${author.name}'s profile`} className={cn('relative block rounded-full after:absolute after:-inset-1 after:content-[""]', FOCUS_RING)}>
                <PersonMark person={author} size="md" />
              </Link>
            ) : (
              <UnlinkedAuthorMark author={author} authorId={authorId} pending={authorPending} />
            ))}
        </div>}
        <div className="min-w-0 flex-1">
          {transcriptRoot && server && actions.onThread ? (
            <>
              <TranscriptRootContent
                root={transcriptRoot}
                server={server}
                stat={stat}
                authors={authors}
                viewerId={viewerId}
                onThread={actions.onThread}
                onOpen={() => {
                  if (Date.now() >= ignoreOpenUntil.current) actions.onThread?.(server);
                }}
              />
              <MessageReactions rx={rx} authors={authors} />
            </>
          ) : <>
          {showHeader && (
            <MessageHeader agent={agent} mirrorDisplay={mirrorDisplay} mirrorSubtitle={mirrorChat?.title ? mirrorRole() : null} author={author} authorId={authorId} pending={authorPending} time={time} msg={server} continuesTranscription={continuesTranscription} />
          )}
          <PrivateLine privateHere={privateHere} askedIn={askedIn} />
          {/* No header line in a grouped message: the pill then sits on a line of its own above the words. */}
          {!showHeader && <TranscriptionMark msg={server} continues={continuesTranscription} grouped />}
          {compact && local && !local.failed && <span className="sr-only"><Trans>Sending</Trans></span>}

          {server?.isDeleted ? (
            <p className="text-[15px] italic leading-[22px] text-muted-foreground"><Trans>Message deleted</Trans></p>
          ) : (
            <>
              {server?.replyToId && !(agent && server.replyToId === prevMessageId) && <QuoteBlock replyToId={server.replyToId} actions={actions} authors={authors} />}
              {local?.replyToId && <QuoteBlock replyToId={local.replyToId} actions={actions} authors={authors} />}
              <EditableContent inThread={inThread} server={server} note={noteEl} draft={draft} saving={saving} error={editError} onChange={setDraft} onSave={() => void save()} onCancel={() => setDraft(null)} />
              {voiceNote && <VoiceBubble msg={voiceNote} translatable={!mine} />}
              {server && (server.kind === 'forward' || server.kind === 'clarify') && <ForwardedBody msg={server} viewerId={viewerId} />}
              {/* A Clarify's own note sits under its quote; a forward's note sits above it. */}
              {draft === null && server?.kind === 'clarify' && noteEl}
              <MessageAttachment msg={msg} server={server} viewerId={viewerId} stat={stat} />
              <MessageReactions rx={rx} authors={authors} />
            </>
          )}
          <OpenSupport agent={agent} server={server} body={msg.body} />{server && mine && !server.isDeleted && <MirrorReplyState messageId={server.id} name={mirrorDisplay} />}

          {local?.failed && <SendFailedNote local={local} actions={actions} />}

          <RepliesLink inThread={inThread} server={server} stat={stat} authors={authors} onThread={actions.onThread} viewerId={viewerId} />
          </>}
          {selected && toolbar}
        </div>
        {!selected && toolbar}
      </div>
      {menuAt && <PopMenu at={menuAt} items={items} reactions={menuReactions} label={t`Message menu`} onClose={() => setMenuAt(null)} />}
    </li>
  );
}
