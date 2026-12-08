/**
 * @file ChatListSearch.tsx
 * @description P1512/P1751: search results panel for the main chat list — Chats, Exact handle, People, and Messages.
 * Extracted from ChatList.tsx to keep both files well under the quality-ratchet limits.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { startDm, type ChatPerson, type ChatSummary } from '@/app/data/chat-service';
import { startDmByHandle, type HandleMatch } from '@/app/data/contact-code-service';
import { ChannelMark, FOCUS_RING, HOVER, MirrorMark, PersonMark } from './chat-kit';
import { focusOpenComposer, requestComposerFocus, useChatNavigate } from './chat-hooks';
import { ensureChatListed } from './ensure-chat-listed';
import { searchHitHeading } from './chat-preview';
import { useChat } from './chat-state';
import { chatErrorText, chatPath, chatTitle, INVITE_PARTNER_PATH, listTime, searchChats } from './chat-view-model';
import { useChatListSearch } from './use-chat-list-search';

const SECTION = 'px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground';

function MiniMark({ chat }: { chat: ChatSummary }) {
  if (chat.kind === 'mirror') return <MirrorMark size="sm" />;
  if (chat.kind === 'dm') return <PersonMark person={chat.other ?? { name: 'Deleted user', deleted: true }} size="sm" />;
  return <ChannelMark kind={chat.kind} size="sm" />;
}

export function ChatListSearch({
  query,
  chats,
  onOpen,
  onClearSearch,
}: {
  query: string;
  chats: ChatSummary[];
  onOpen: (c: ChatSummary, messageId?: string) => void;
  onClearSearch: () => void;
}) {
  const go = useChatNavigate();
  const { refresh, revision } = useChat();
  const remote = useChatListSearch(query, revision);
  const [starting, setStarting] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const matches = useMemo(() => searchChats(chats, query), [chats, query]);
  const byId = useMemo(() => new Map(chats.map((c) => [c.conversationId, c])), [chats]);
  const renderableMessages = useMemo(() => remote.messages.filter((hit) => byId.has(hit.conversationId)), [remote.messages, byId]);

  // Dedupe: if the exact-handle hit is already shown under Chats (as a 1:1 DM) or People, don't render a second row.
  const handleHit = remote.handleHit;
  const inMatchedDm = !!handleHit && matches.some((c) => c.kind === 'dm' && c.other?.id === handleHit.id);
  const inPeople = !!handleHit && remote.people.some((p) => p.id === handleHit.id);
  const showHandleHit = !!handleHit && !inMatchedDm && !inPeople;

  const startAndOpen = async (key: string, start: () => Promise<string>) => {
    setStarting(key);
    try {
      const id = await start();
      if (!alive.current) return;
      const listed = await ensureChatListed({ chats, refresh }, id);
      if (!alive.current) return;
      if (listed === 'failed') {
        toast.error('Could not open this chat. Try again.');
        return;
      }
      onClearSearch();
      if (go(chatPath(id)) !== 'none') requestComposerFocus(id);
      else focusOpenComposer();
    } catch (e) {
      if (!alive.current) return;
      toast.error(chatErrorText(e, 'Could not start this chat.'));
    } finally {
      if (alive.current) setStarting(null);
    }
  };

  const messagePerson = (person: ChatPerson) => void startAndOpen(person.id, () => startDm(person.id));
  const messageHandle = (hit: HandleMatch) => void startAndOpen(hit.id, () => startDmByHandle(hit.slug, hit.id));

  const nothing =
    remote.status === 'ready' &&
    !remote.failed &&
    matches.length === 0 &&
    !showHandleHit &&
    remote.people.length === 0 &&
    renderableMessages.length === 0;

  return (
    <div data-testid="search-results">
      {matches.length > 0 && (
        <>
          <h2 className={SECTION}>Chats</h2>
          <ul aria-label="Chat results">
            {matches.map((c) => (
              <li key={c.conversationId}>
                <button type="button" onClick={() => onOpen(c)} className={cn('flex min-h-14 w-full items-center gap-3 px-3 text-left', HOVER, FOCUS_RING)}>
                  <span className="shrink-0 [&>*]:!h-8 [&>*]:!w-8">
                    <MiniMark chat={c} />
                  </span>
                  <span className="min-w-0 truncate text-[15px] text-foreground">{chatTitle(c)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {showHandleHit && handleHit && (
        <>
          <h2 className={SECTION}>Exact handle</h2>
          <ul aria-label="Exact handle result">
            <li className="flex items-center gap-2 px-3" data-testid="chat-search-handle-result">
              <PersonMark person={handleHit} size="sm" />
              <div className="min-w-0 flex-1 py-2">
                <p className="truncate text-[15px] text-foreground">{handleHit.name}</p>
                <p className="break-words text-xs text-muted-foreground">@{handleHit.slug}</p>
              </div>
              <Button variant="outline" className="min-h-10 shrink-0" disabled={starting !== null} onClick={() => messageHandle(handleHit)} aria-label={`Message ${handleHit.name}`}>
                Message
              </Button>
            </li>
          </ul>
        </>
      )}
      {remote.people.length > 0 && (
        <>
          <h2 className={SECTION}>People</h2>
          <ul aria-label="People results">
            {remote.people.map((p) => {
              const subtitle = handleHit?.id === p.id ? `${p.shared} · @${handleHit.slug}` : p.shared;
              return (
                <li key={p.id} className="flex items-center gap-2 px-3">
                  <PersonMark person={p} size="sm" />
                  <div className="min-w-0 flex-1 py-2">
                    <p className="truncate text-[15px] text-foreground">{p.name}</p>
                    <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
                  </div>
                  <Button variant="outline" className="min-h-10 shrink-0" disabled={starting !== null} onClick={() => messagePerson(p)} aria-label={`Message ${p.name}`}>
                    Message
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {renderableMessages.length > 0 && (
        <>
          <h2 className={SECTION}>Messages</h2>
          <ul aria-label="Message results">
            {renderableMessages.map((hit) => {
              const chat = byId.get(hit.conversationId);
              if (!chat) return null;
              return (
                <li key={hit.messageId}>
                  <button type="button" onClick={() => onOpen(chat, hit.messageId)} className={cn('block min-h-14 w-full px-3 py-2 text-left', HOVER, FOCUS_RING)}>
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">{searchHitHeading(hit, chatTitle(chat))}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{listTime(hit.createdAt)}</span>
                    </span>
                    <span className="line-clamp-2 break-words text-sm text-muted-foreground">{hit.body}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {remote.status === 'loading' && (
        <p role="status" className="px-3 py-3 text-sm text-muted-foreground">
          Searching…
        </p>
      )}
      {remote.failed && (
        <div role="alert" className="flex items-center justify-between gap-2 px-3 py-3 text-sm text-muted-foreground">
          <span>Search could not finish. Check your connection and try again.</span>
          <Button type="button" variant="outline" size="sm" className="min-h-10 shrink-0" onClick={remote.retry}>
            Retry
          </Button>
        </div>
      )}
      {nothing && (
        <div className="flex flex-col items-center gap-3 px-6 py-10 text-center" data-testid="search-empty">
          <p className="text-sm text-muted-foreground">No one and nothing matches “{query}”.</p>
          <Button asChild variant="outline" className="min-h-10">
            <Link to={INVITE_PARTNER_PATH}>Invite a Clarity Partner</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
