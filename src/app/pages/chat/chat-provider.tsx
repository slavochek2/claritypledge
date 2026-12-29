/**
 * @file chat-provider.tsx
 * @description P1512: one chat subscription for the signed-in user.
 *
 * Owns the chat list, the single Realtime subscription (subscribeToChat), the Home unread count,
 * the author cache, the outbox of unconfirmed sends and the block actions. Realtime is a hint, never
 * the source of truth: the list and the open conversation refetch on every (re)subscribe, on window
 * focus and on tab-visible, and a visible open conversation refetches on a slow timer too.
 *
 * Cost shape: a Realtime message patches its list row locally (preview, time, unread + 1) and a full
 * list read follows only after a quiet two seconds, at once only for a conversation the list does not
 * know. A thread reply changes nothing in the list, so it triggers no read at all.
 *
 * Everything is keyed by user: the state lives in an inner component remounted when the signed-in
 * user changes, so one person's chats, badge, authors and unsent messages can never be seen by the next.
 *
 * Mounted once above the routes so the Home badge in the sidebar and the phone bottom bar works on
 * every page, not only on Home. It stays idle inside ?embed=true, /live* and /transcribe*.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { markReadAndClear } from './mark-read';
import { listMentions, listTags } from './unseen-mentions';
import { applyOverrides, readChatList, type Override } from './chat-list-read';
import { sentPreview } from './mention-text';
import { isTranscriptionAppend, patchRow } from './chat-refetch';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useChatLayerPlace } from '@/app/contexts/call-presence';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { useHomeReadiness } from '@/app/routes/home-readiness';
import {
  blockUser,
  markThreadMentionsSeen,
  setChatState,
  sendMessage as sendMessageRpc,
  subscribeToChat,
  unblockUser,
  type ChatMemberState,
  type ChatSummary,
} from '@/app/data/chat-service';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { emitChatResync } from '@/app/data/chat-calls';
import { useChatNavigate } from './chat-hooks';
import { useUserScopedReset } from './use-user-scoped-reset';
import { ChatContext, RESYNC, TIMER_RESYNC, type ChatContextValue, type ChatEvent, type LocalMessage, type SendInput } from './chat-state';
import { chatErrorText, compareTimestamps, routeLevel, unreadChatCount } from './chat-view-model';
import { MirrorProvider } from './mirror-provider';
import { AUTHOR_RETRIES, AUTHOR_RETRY_MS, AUTHOR_SOFT_MS, LIST_POLL_MS, REFRESH_DEBOUNCE_MS, SAFETY_POLL_MS } from './chat-timing';

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user, session } = useAuth();
  const { state } = useHomeReadiness();
  const { pathname, embedded } = useChatLayerPlace();
  // P1560: the key below remounts the WHOLE app under this provider. A session/profile re-read flips
  // the readiness to `pending` for a moment while the same person is still signed in (slow network:
  // every few seconds), and dropping to `none` there remounted the page the reader was using.
  //
  // Identity comes from the authenticated SESSION, never from the cached profile: AuthContext keeps
  // the previous person's profile in `user` while it fetches the next one's. A `pending` check may
  // hold the held person only while the session still belongs to them; a different session drops it
  // at once, so nobody sees the previous person's chats, outbox or mirror.
  const sessionUserId = session?.user?.id ?? null;
  // State, adjusted during render (React's documented pattern), not refs: a concurrent render that
  // is abandoned (a transition that suspends) never commits its state, so it cannot bump the key.
  const [identity, setIdentity] = useState<{ userId: string | null; epoch: number }>({ userId: null, epoch: 0 });
  // A person is accepted ONLY when the session is theirs: signed in, or held through a `pending` check.
  // Any mismatch or a missing session means nobody (a cached profile of the previous person, or a
  // profile fetch for the next one that failed, must not bring the previous person back).
  let next: string | null = null;
  if (state === 'signed-in' && user && sessionUserId === user.id) next = user.id;
  else if (state === 'pending' && identity.userId !== null && sessionUserId === identity.userId) next = identity.userId;
  let current = identity;
  if (next !== identity.userId) {
    // Only a person LEAVING (signed out, or replaced by someone else) bumps the epoch, which is what
    // the remount exists for. Nobody -> the first person (the session restoring on a page load)
    // carries nothing over, so it keeps the key.
    current = { userId: next, epoch: identity.userId !== null ? identity.epoch + 1 : identity.epoch };
    setIdentity(current);
  }
  const userId = current.userId;

  useUserScopedReset(userId);

  // A different person is a different provider (key = epoch): nothing carries over.
  return (
    <ChatProviderInner key={current.epoch} userId={userId} enabled={!embedded} listShown={routeLevel(pathname) === 'list'}>
      {/* P1520: the mirror's replies and face, for the same signed-in user */}
      <MirrorProvider enabled={!!userId && !embedded}>{children}</MirrorProvider>
    </ChatProviderInner>
  );
}

let localCounter = 0;

function ChatProviderInner({ userId, enabled, listShown, children }: { userId: string | null; enabled: boolean; listShown: boolean; children: ReactNode }) {
  useLanguage();
  const { user } = useAuth();
  // The provider outlives every screen, so this one always knows where the person is now.
  const goToChat = useChatNavigate();

  const [chats, setChats] = useState<ChatSummary[]>([]);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  const [status, setStatus] = useState<ChatContextValue['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [fetchedAuthors, setAuthors] = useState<Record<string, ChatAuthor>>({});
  // The signed-in person is known from the session: their own messages never wait on a lookup.
  const self = user?.id ?? null;
  const selfName = user?.name;
  const selfSlug = user?.slug;
  const selfAvatarUrl = user?.avatarUrl;
  const selfAvatarColor = user?.avatarColor;
  const selfPledged = user?.hasPledged;
  const authors = useMemo<Record<string, ChatAuthor>>(
    () =>
      self && selfName
        ? {
            [self]: { id: self, name: selfName, slug: selfSlug ?? null, avatarUrl: selfAvatarUrl ?? null, avatarColor: selfAvatarColor ?? null, hasPledged: selfPledged === true },
            ...fetchedAuthors,
          }
        : fetchedAuthors,
    [self, selfName, selfSlug, selfAvatarUrl, selfAvatarColor, selfPledged, fetchedAuthors],
  );
  const [missingAuthors, setMissingAuthors] = useState<ReadonlySet<string>>(new Set());
  const [outbox, setOutbox] = useState<LocalMessage[]>([]);
  const [revision, setRevision] = useState(0);

  const listeners = useRef(new Set<(e: ChatEvent) => void>());
  const overrides = useRef(new Map<string, Override>());
  const seq = useRef(0);
  const loaded = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewing = useRef<string | null>(null);
  const listShownRef = useRef(listShown);
  listShownRef.current = listShown;
  const authorsRef = useRef(authors);
  authorsRef.current = authors;
  const authorsPending = useRef(new Set<string>());
  const authorsMissing = useRef(new Set<string>());
  const authorsAttempts = useRef(new Map<string, number>());
  // Authors shown from the chat list (no profile read yet) and authors whose read failed: both are tried again.
  const authorsSeeded = useRef(new Set<string>());
  const authorsFailed = useRef(new Set<string>());
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  // clientIds of my own messages the server has confirmed over Realtime: an entry whose reply was lost
  // (the RPC rejected after the row was stored) is delivered, not failed.
  const delivered = useRef(new Set<string>());

  const emit = useCallback((event: ChatEvent) => {
    listeners.current.forEach((l) => l(event));
  }, []);

  const withOverrides = useCallback((rows: ChatSummary[]) => applyOverrides(rows, overrides.current), []);

  const refresh = useCallback(async (): Promise<ChatSummary[] | null> => {
    if (!userId) return null;
    const mine = ++seq.current;
    try {
      const { rows, tags, late } = await readChatList();
      if (mine !== seq.current) return null;
      loaded.current = true;
      // Slow tags never hold back the list; their answer is shown when it comes, not at the next poll.
      void late?.then((found) => {
        if (found && mine === seq.current) setChats((prev) => withOverrides(listTags(prev, found, prev)));
      });
      const next = withOverrides(listTags(rows, tags, chatsRef.current));
      setChats(next);
      setStatus('ready');
      setError(null);
      return next;
    } catch (e) {
      if (mine !== seq.current) return null;
      // A failed refetch keeps the list we have; only the very first load shows the error state.
      if (!loaded.current) {
        setStatus('error');
        setError(chatErrorText(e, t`Could not load your chats.`));
      }
      return null;
    }
  }, [userId, withOverrides]);

  const scheduleRefresh = useCallback(
    (ms: number = REFRESH_DEBOUNCE_MS) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void refresh();
      }, ms);
    },
    [refresh],
  );

  useEffect(() => {
    if (!userId || !enabled) return;
    loaded.current = false;
    setStatus('loading');
    void refresh();

    const resync = (event: ChatEvent = RESYNC) => {
      void refresh();
      setRevision((r) => r + 1);
      emit(event);
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      resync();
      // P1711 D20: a return to the tab re-reads the person's calls too (an answer or hang-up missed while hidden).
      // The call list coalesces this with a subscribe in flight to one read.
      emitChatResync();
    };
    const unsubscribe = subscribeToChat(
      (event) => {
        emit({ type: 'message', event });
        const m = event.message;
        if (event.type === 'INSERT' && m.clientId && m.authorId === userId) {
          const key = m.clientId;
          delivered.current.add(key);
          // My own message is stored: its outbox entry is done, pending or failed, and the RPC's later
          // answer (reply or error) is ignored.
          setOutbox((prev) => prev.filter((l) => l.clientId !== key));
        }
        if (event.type === 'UPDATE') setRevision((r) => r + 1);
        // A thread reply changes nothing the list shows: no list work at all.
        // P1521: unless it tags this person (or is one they were tagged in): the list then says so. What the marker shows is the server's word only.
        if (m.threadRootId) {
          // Not while the tab is hidden: coming back to it reads the list anyway.
          if (document.visibilityState === 'visible' && listMentions(event, userId, chatsRef.current)) scheduleRefresh();
          return;
        }
        const name = m.authorId ? authorsRef.current[m.authorId]?.name ?? null : null;
        let unknown = false;
        setChats((prev) => {
          const patched = patchRow(prev, event, userId, viewing.current, name);
          unknown = patched.unknown;
          return patched.chats;
        });
        // A chat the list has never seen (a new DM, a new channel) needs the real row, now.
        if (unknown) {
          if (timer.current) clearTimeout(timer.current);
          void refresh();
        } else if (!isTranscriptionAppend(event)) scheduleRefresh();
      },
      (state: ChatMemberState) => {
        // Another device of this user changed read / archive state.
        if (state.profileId !== userId) return;
        setChats((prev) =>
          prev.map((c) => {
            if (c.conversationId !== state.conversationId) return c;
            const readAll =
              !!state.lastReadAt && (!c.lastMessage || compareTimestamps(state.lastReadAt, c.lastMessage.createdAt) >= 0);
            return {
              ...c,
              archived: state.archived,
              manualUnread: state.manualUnread,
              lastReadAt: state.lastReadAt,
              unreadCount: readAll ? 0 : c.unreadCount,
            };
          }),
        );
        scheduleRefresh();
      },
      resync,
    );
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    // Only a visible, open conversation needs the timer; everything else wakes on focus or an event.
    const poll = setInterval(() => {
      if (viewing.current && document.visibilityState === 'visible') resync(TIMER_RESYNC);
    }, SAFETY_POLL_MS);
    // The list alone (no conversation open): a slower, list-only re-read, so a missed first event cannot leave it stale for long.
    const listPoll = setInterval(() => {
      if (listShownRef.current && !viewing.current && document.visibilityState === 'visible') void refresh();
    }, LIST_POLL_MS);
    return () => {
      clearInterval(poll);
      clearInterval(listPoll);
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      // A response for the previous user must not land after sign-out or a switch.
      // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node: the latest value is the point
      seq.current++;
    };
  }, [userId, enabled, refresh, scheduleRefresh, emit]);

  /** Applies a local change at once, runs the write, then lets the server's answer replace it. */
  const runOp = useCallback(
    async (conversationId: string, patch: Override, call: () => Promise<void>, quiet: boolean) => {
      overrides.current.set(conversationId, { ...overrides.current.get(conversationId), ...patch });
      setChats((prev) => withOverrides(prev));
      try {
        await call();
      } catch (e) {
        if (!quiet) toast.error(chatErrorText(e));
      } finally {
        overrides.current.delete(conversationId);
        seq.current++; // an older in-flight refetch must not undo this change
        scheduleRefresh(300);
      }
    },
    [scheduleRefresh, withOverrides],
  );

  const setArchived = useCallback(
    (conversationId: string, archived: boolean, quiet = false) =>
      runOp(conversationId, { archived }, () => setChatState(conversationId, { archived }), quiet),
    [runOp],
  );
  const setManualUnread = useCallback(
    (conversationId: string, manualUnread: boolean) =>
      runOp(conversationId, { manualUnread }, () => setChatState(conversationId, { manualUnread }), false),
    [runOp],
  );
  const markRead = useCallback(
    (conversationId: string, throughMessageId?: string) =>
      runOp(conversationId, { read: true }, () => markReadAndClear(conversationId, throughMessageId), true),
    [runOp],
  );

  const markThreadMentions = useCallback(
    (conversationId: string, threadRootId?: string, throughMessageId?: string) =>
      runOp(conversationId, { threadSeen: threadRootId ?? 'all' }, () => markThreadMentionsSeen(conversationId, threadRootId, throughMessageId), true),
    [runOp],
  );

  /** P1520: an open conversation re-reads (a mirror reply was confirmed, but its Realtime event may be missed). */
  const resync = useCallback(() => {
    setRevision((r) => r + 1);
    emit({ type: 'resync' });
  }, [emit]);

  const subscribe = useCallback((listener: (e: ChatEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const setViewing = useCallback((conversationId: string | null) => {
    viewing.current = conversationId;
  }, []);

  // ---- the outbox: sends live here, above any conversation, so a failure survives switching chats ----
  const deliver = useCallback(
    async (local: LocalMessage) => {
      try {
        const row = await sendMessageRpc({
          conversationId: local.conversationId,
          threadRootId: local.threadRootId ?? undefined,
          ...local.input,
          // The same key on every attempt of this entry: a reply that was lost cannot make a second message.
          clientId: local.clientId ?? undefined,
        });
        // The Realtime copy already settled this send: nothing left to do.
        if (local.clientId && delivered.current.has(local.clientId)) return;
        setOutbox((prev) => prev.filter((l) => l.localId !== local.localId));
        emit({ type: 'sent', message: row });
        if (!row.threadRootId && userId) {
          setChats((prev) => patchRow(prev, { type: 'INSERT', message: row }, userId, viewing.current, null).chats);
          scheduleRefresh();
        }
      } catch (e) {
        if (local.clientId && delivered.current.has(local.clientId)) {
          setOutbox((prev) => prev.filter((l) => l.localId !== local.localId));
          return;
        }
        setOutbox((prev) =>
          prev.map((l) => (l.localId === local.localId ? { ...l, pending: false, failed: true, error: chatErrorText(e, t`Not sent.`) } : l)),
        );
      }
    },
    [emit, scheduleRefresh, userId],
  );

  const sendMessage = useCallback(
    (conversationId: string, threadRootId: string | undefined, input: SendInput) => {
      const localId = `local-${++localCounter}`;
      const local: LocalMessage = {
        id: localId,
        localId,
        pending: true,
        failed: false,
        conversationId,
        authorId: userId,
        ...sentPreview(input.body),
        createdAt: new Date().toISOString(),
        editedAt: null,
        deletedAt: null,
        isDeleted: false,
        replyToId: input.replyToId ?? null,
        threadRootId: threadRootId ?? null,
        forwardedFromMessageId: null,
        forwardAuthorId: null,
        forwardSnapshot: null,
        kind: 'message',
        attachmentKind: input.attachment?.kind ?? null,
        attachmentId: input.attachment?.id ?? null,
        clientId: crypto.randomUUID(),
        input,
      };
      setOutbox((prev) => [...prev, local]);
      return deliver(local);
    },
    [userId, deliver],
  );

  const retrySend = useCallback(
    (localId: string) => {
      const failed = outboxRef.current.find((l) => l.localId === localId);
      if (!failed) return Promise.resolve();
      const again: LocalMessage = { ...failed, pending: true, failed: false, error: undefined };
      setOutbox((prev) => prev.map((l) => (l.localId === localId ? again : l)));
      return deliver(again);
    },
    [deliver],
  );

  const discardSend = useCallback((localId: string) => setOutbox((prev) => prev.filter((l) => l.localId !== localId)), []);

  // ---- authors ----
  const ensureAuthorsRef = useRef<(ids: string[]) => void>(() => undefined);
  const ensureAuthors = useCallback((ids: string[]) => {
    const need = [
      ...new Set(
        ids.filter(
          (id) =>
            id &&
            (!authorsRef.current[id] || authorsSeeded.current.has(id)) &&
            !authorsPending.current.has(id) &&
            !authorsMissing.current.has(id),
        ),
      ),
    ];
    if (need.length === 0) return;
    need.forEach((id) => authorsPending.current.add(id));
    // Whatever the chat list already says about a person (a 1:1's other side, a last message's sender).
    const cached = (id: string): ChatAuthor | null => {
      for (const c of chatsRef.current) {
        if (c.other?.id === id) return { id, name: c.other.name, slug: c.other.slug, avatarUrl: c.other.avatarUrl, avatarColor: c.other.avatarColor, hasPledged: false };
        if (c.lastMessage?.authorId === id && c.lastMessage.authorName) {
          return { id, name: c.lastMessage.authorName, slug: null, avatarUrl: null, avatarColor: null, hasPledged: false };
        }
      }
      return null;
    };
    // No profile (yet): the cached name if there is one, else "Unknown member". A real profile that arrives later wins.
    const fallBack = (some: string[]) => {
      const open = some.filter((id) => !authorsRef.current[id] || authorsSeeded.current.has(id));
      const seeds: Record<string, ChatAuthor> = {};
      const none: string[] = [];
      for (const id of open) {
        authorsFailed.current.add(id);
        const c = authorsRef.current[id] ? null : cached(id);
        if (c) {
          seeds[id] = c;
          authorsSeeded.current.add(id);
        } else if (!authorsRef.current[id]) none.push(id);
      }
      if (Object.keys(seeds).length) setAuthors((prev) => ({ ...Object.fromEntries(Object.entries(seeds).filter(([id]) => !prev[id])), ...prev }));
      if (none.length) setMissingAuthors((prev) => new Set([...prev, ...none]));
    };
    getChatAuthors(need)
      .then((rows) => {
        const found = new Set(rows.map((r) => r.id));
        const gone = need.filter((id) => !found.has(id));
        gone.forEach((id) => authorsMissing.current.add(id));
        if (gone.length) setMissingAuthors((prev) => new Set([...prev, ...gone]));
        if (rows.length) setAuthors((prev) => ({ ...prev, ...Object.fromEntries(rows.map((r) => [r.id, r])) }));
        rows.forEach((r) => {
          authorsSeeded.current.delete(r.id);
          authorsFailed.current.delete(r.id);
        });
        need.forEach((id) => authorsAttempts.current.delete(id));
      })
      .catch(() => {
        // A dropped connection must not leave "Unknown" on screen for the rest of the visit: ask
        // again a few times, a little later each time, and meanwhile fall back (at once when offline).
        if (typeof navigator !== 'undefined' && navigator.onLine === false) fallBack(need);
        else setTimeout(() => fallBack(need), AUTHOR_SOFT_MS);
        const again = need.filter((id) => (authorsAttempts.current.get(id) ?? 0) < AUTHOR_RETRIES);
        const gaveUp = need.filter((id) => !again.includes(id));
        if (gaveUp.length) fallBack(gaveUp);
        again.forEach((id) => authorsAttempts.current.set(id, (authorsAttempts.current.get(id) ?? 0) + 1));
        if (again.length) {
          const wait = AUTHOR_RETRY_MS * (authorsAttempts.current.get(again[0] as string) ?? 1);
          setTimeout(() => ensureAuthorsRef.current(again), wait);
        }
      })
      .finally(() => need.forEach((id) => authorsPending.current.delete(id)));
  }, []);
  // Back online: names that fell back are read again.
  useEffect(() => {
    const onOnline = () => {
      const ids = [...authorsFailed.current];
      ids.forEach((id) => authorsAttempts.current.delete(id));
      ensureAuthorsRef.current(ids);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);
  ensureAuthorsRef.current = ensureAuthors;

  // Blocking changes what the list says (canSend, blockedByMe): read it back before returning.
  const block = useCallback(
    async (profileId: string) => {
      await blockUser(profileId);
      await refresh();
    },
    [refresh],
  );
  const unblock = useCallback(
    async (profileId: string) => {
      await unblockUser(profileId);
      await refresh();
    },
    [refresh],
  );

  const unreadCount = useMemo(() => unreadChatCount(chats), [chats]);

  const value = useMemo<ChatContextValue | null>(
    () =>
      userId
        ? {
            userId,
            status,
            error,
            chats,
            unreadCount,
            refresh,
            setArchived,
            setManualUnread,
            markRead,
            markThreadMentions,
            subscribe,
            setViewing,
            revision,
            authors,
            missingAuthors,
            ensureAuthors,
            outbox,
            sendMessage,
            retrySend,
            discardSend,
            block,
            unblock,
            goToChat,
            resync,
          }
        : null,
    [userId, status, error, chats, unreadCount, refresh, setArchived, setManualUnread, markRead, markThreadMentions, subscribe, setViewing, revision, authors, missingAuthors, ensureAuthors, outbox, sendMessage, retrySend, discardSend, block, unblock, goToChat, resync],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
