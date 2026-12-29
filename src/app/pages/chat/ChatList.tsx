/**
 * @file ChatList.tsx
 * @description P1512/P1751/P1852: the chat list — search, a "+" for a new message, the Meeting button, the
 * Inbox / Unread / Partners / Channels tabs, the Archived row (P1929: first in the Inbox; it opens the Archived page here), and the rows.
 * P1801: with no chat besides the mirror, Inbox shows ChatsEmptyState (the signed-in landing has to be worth landing on).
 *
 * Search looks across your own chats by title, exact @handle (findProfileByHandle), connected
 * people + admin (searchPeople), and message text (searchMessages) via ChatListSearch.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { ChatListCallMark } from './call/ChatListCallMark';
import { listPreview } from './chat-preview';
import { useMemo, useRef, useState } from 'react';
import { AtSign, Plus, Search, X } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { isChatUnread, type ChatSummary } from '@/app/data/chat-service';
import { ArchivedPage, ArchivedRow } from './ArchivedChats';
import { ChatRowMenu } from './ChatRowMenu';
import { ChatListSearch } from './ChatListSearch';
import { archivedChats } from './archived-chats';
import { useArchiveView } from './use-archive-view';
import { useClarifyChat } from './use-clarify-chat';
import { useRowLongPress } from './use-row-long-press';
import { ChannelMark, CountBadge, FOCUS_RING, HOVER, InlineError, ListSkeleton, MirrorMark, PersonMark } from './chat-kit';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';
import { useChatNavigate } from './chat-hooks';
import { NewMessageDialog } from './NewMessageDialog';
import { ChatsEmptyState } from './ChatsEmptyState';
import { NewMeetingButton } from './meeting/NewMeetingButton';
import { NewMeetingDialog } from './meeting/NewMeetingDialog';
import { useChat } from './chat-state';
import { threadTagToOpen } from './unseen-mentions';
import { CHAT_TABS, chatPath, chatTitle, listTime, mirrorRole, splitChats, unreadChatCount, type ChatTab } from './chat-view-model';

/** The open chat: a light tint and a blue edge (never a blue fill, which hid the avatar and hurt contrast). */
const SELECTED_ROW = 'bg-blue-50 shadow-[inset_3px_0_0_0_#2563eb]';

function ChatMark({ chat, active }: { chat: ChatSummary; active: boolean }) {
  useLanguage();
  if (chat.kind === 'mirror') return <MirrorMark size="list" />;
  if (chat.kind === 'dm') return <PersonMark person={chat.other ?? { name: t`Deleted user`, deleted: true }} size="list" />;
  return <ChannelMark kind={chat.kind} size="list" selected={active} />;
}

/** P1521: an @ beside the count while a tag of the viewer is unseen. */
function UnreadBadge({ chat }: { chat: ChatSummary }) {
  useLanguage();
  return (
    <>
      {!!chat.unseenMentions?.length && (
        <span role="img" aria-label={t`You were tagged`} data-testid="mention-badge" className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white">
          <AtSign className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
        </span>
      )}
      <UnreadCount chat={chat} />
    </>
  );
}

function UnreadCount({ chat }: { chat: ChatSummary }) {
  useLanguage();
  if (chat.unreadCount > 0) return <CountBadge n={chat.unreadCount} />;
  if (chat.manualUnread) return <span role="img" aria-label={t`Marked unread`} className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-600" />;
  return null;
}

// ---------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------
function ChatRow({ chat, active, viewerId, onOpen, onClarify }: { chat: ChatSummary; active: boolean; viewerId: string; onOpen: (c: ChatSummary) => void; onClarify: (conversationId: string) => void }) {
  useLanguage();
  const [menu, setMenu] = useState(false);
  const longPress = useRowLongPress(() => setMenu(true));
  const title = chatTitle(chat);
  const unread = isChatUnread(chat);
  const preview = listPreview(chat, viewerId);
  const when = listTime(chat.lastMessage?.createdAt);

  return (
    <li data-chat={chat.conversationId} className="group relative">
      <button
        type="button"
        {...longPress.handlers}
        onClick={(e) => {
          if (longPress.swallowClick()) {
            e.preventDefault();
            return;
          }
          onOpen(chat);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
        aria-current={active ? 'true' : undefined}
        className={cn('flex min-h-[68px] w-full items-center gap-3 px-3 py-2 text-left', active ? SELECTED_ROW : HOVER, FOCUS_RING, 'focus-visible:ring-inset')}
      >
        <ChatMark chat={chat} active={active} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={cn('min-w-0 flex-1 truncate text-[15px] text-foreground', unread ? 'font-bold' : 'font-semibold')} data-testid="row-title">
              {/* A renamed mirror's own name gets the whole line; its role moves to the second line. */}
              {chat.kind === 'mirror' ? chat.title ?? mirrorRole(chat) : title}
            </span>
            <ChatListCallMark conversationId={chat.conversationId} />
            <span className={cn('shrink-0 text-xs', active ? 'text-gray-700' : 'text-muted-foreground')}>{when}</span>
            {/* The row menu button sits over this slot, so the time never moves when it appears. */}
            <span className="w-8 shrink-0" aria-hidden="true" />
          </span>
          <span className="mt-0.5 flex items-center gap-2">
            <span className={cn('flex min-w-0 flex-1 text-sm', unread ? 'text-foreground' : active ? 'text-gray-700' : 'text-muted-foreground', chat.lastMessage?.isDeleted && 'italic')}>
              {chat.kind === 'mirror' && chat.title && (
                <span className={cn('shrink-0 whitespace-pre not-italic', active ? 'text-gray-700' : 'text-muted-foreground')} data-testid="row-role">
                  {mirrorRole(chat)} ·{' '}
                </span>
              )}
              <span className="min-w-0 truncate">
                {/* Gray like the rest of a read row; only an unread row emphasises the name, in bold (never blue). */}
                {preview.prefix && <span className={unread ? 'font-semibold text-foreground' : undefined}>{preview.prefix}</span>}
                {preview.text || (chat.lastMessage ? '' : t`No messages yet`)}
              </span>
            </span>
            <UnreadBadge chat={chat} />
          </span>
        </span>
      </button>
      <ChatRowMenu chat={chat} active={active} title={title} open={menu} onOpenChange={setMenu} onClarify={onClarify} />
    </li>
  );
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------
/** What stands in for the rows until the chats are read; null once they are. */
function listStandIn({ status, refresh }: Pick<ReturnType<typeof useChat>, 'status' | 'refresh'>) {
  if (status === 'loading') return <ListSkeleton />;
  if (status === 'error') return <InlineError message={t`Could not load your chats. Try again.`} onRetry={() => void refresh()} />;
  return null;
}

export function ChatList({ activeId }: { activeId: string | null }) {
  useLanguage();
  const chat = useChat();
  const go = useChatNavigate();
  // one call for every row: a row that called it would re-render on each navigation (it reads the location)
  const clarifyChat = useClarifyChat();
  const [tab, setTab] = useState<ChatTab>('inbox');
  const [query, setQuery] = useState('');
  const archive = useArchiveView();
  const [composing, setComposing] = useState(false);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const newMessageButton = useRef<HTMLButtonElement>(null);
  const meetingButton = useRef<HTMLButtonElement>(null);

  const { chats } = chat;
  const language = useLanguage();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
  const split = useMemo(() => splitChats(chats, tab), [chats, tab, language]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
  const archived = useMemo(() => archivedChats(chats), [chats, language]);
  const unreadTotal = useMemo(() => unreadChatCount(chats), [chats]);
  // The mirror is always there, so "no chats" means no chat besides it.
  const hasOtherChat = chats.some((c) => c.kind !== 'mirror');
  const q = query.trim();
  const emptyScreen = !q && chat.status === 'ready' && tab === 'inbox' && !hasOtherChat;

  // From the list a chat is pushed; with a chat already open beside it (desktop) the new one swaps in its place (chatNav).
  const open = (c: ChatSummary, messageId?: string) => {
    setQuery('');
    // P1521: straight to the thread of an unseen tag; by way of the chat, it would look for the reply among its own messages and report it missing.
    go(chatPath(c.conversationId, messageId ? { messageId } : threadTagToOpen(c)));
  };

  const rows = (list: ChatSummary[]) =>
    list.map((c) => <ChatRow key={c.conversationId} chat={c} active={c.conversationId === activeId} viewerId={chat.userId} onOpen={open} onClarify={clarifyChat} />);
  const notReady = listStandIn(chat);

  if (archive.shown) {
    return (
      <ArchivedPage pressedAt={archive.pressedAt} onBack={archive.close} ready={!notReady} empty={archived.length === 0}>
        {notReady ?? <ul aria-label={t`Archived chats`}>{rows(archived)}</ul>}
      </ArchivedPage>
    );
  }

  return (
    <section aria-label={t`Chats`} className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="chat-list">
      <h1 className="sr-only"><Trans>Chats</Trans></h1>
      <div className="shrink-0 bg-background">
        <div className="flex items-center gap-2 px-3 pb-2 pt-3">
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-muted px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring max-[400px]:gap-1 max-[400px]:pr-1">
            {/* On a narrow phone the typed words need the glass's room (P1852: the labelled Meeting button took it). */}
            <Search className={cn('h-4 w-4 shrink-0', query && 'max-[400px]:hidden')} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t`Search, @handle`}
              aria-label={t`Search chats and people`}
              className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button type="button" aria-label={t`Clear search`} onClick={() => setQuery('')} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-accent">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </label>
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  ref={newMessageButton}
                  type="button"
                  aria-label={t`New message`}
                  onClick={() => setComposing(true)}
                  className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border', SECONDARY_PILL_COLOURS, FOCUS_RING)}
                >
                  <Plus className="h-5 w-5" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent><Trans>New message</Trans></TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <NewMeetingButton ref={meetingButton} outlined={emptyScreen} onClick={() => setMeetingOpen(true)} />
        </div>
        {!q && (
          <div role="tablist" aria-label={t`Folders`} className="flex min-w-0 gap-0.5 overflow-x-auto border-b px-2 [scrollbar-width:none]">
            {CHAT_TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                onClick={() => setTab(entry.id)}
                className={cn(
                  'inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-sm font-medium',
                  FOCUS_RING,
                  tab === entry.id ? 'border-blue-600 text-blue-700' : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {entry.label}
                {entry.id === 'unread' && <CountBadge n={unreadTotal} className="h-[18px] min-w-[18px] px-1 text-[10px]" label={t`${plural(unreadTotal, { one: '# unread chats', other: '# unread chats' })}`} />}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="chat-list-scroll">
        {q ? (
          <ChatListSearch query={q} chats={chats} onOpen={open} onClearSearch={() => setQuery('')} />
        ) : (
          notReady ?? <>
            {tab === 'inbox' && archived.length > 0 && <ArchivedRow ref={archive.row} count={archived.length} onOpen={archive.open} />}
            <ul aria-label={t`Chats`}>{rows(split.active)}</ul>
            {/* P1801: only once the list has loaded (this branch), so a returning person never sees it flash. */}
            {emptyScreen ? (
              <ChatsEmptyState onNewMeeting={() => setMeetingOpen(true)} />
            ) : (
              split.active.length === 0 && (
                <p className="px-6 py-10 text-center text-sm text-muted-foreground" data-testid="tab-empty">
                  {tab === 'unread' ? t`You are all caught up.` : tab === 'partners' ? t`No chats with Clarity Partners yet.` : tab === 'channels' ? t`No channels yet.` : t`No chats yet.`}
                </p>
              )
            )}
          </>
        )}
      </div>
      <NewMeetingDialog open={meetingOpen} onOpenChange={setMeetingOpen} returnFocus={meetingButton} />
      {composing && <NewMessageDialog returnFocus={newMessageButton} onClose={() => setComposing(false)} />}
    </section>
  );
}
