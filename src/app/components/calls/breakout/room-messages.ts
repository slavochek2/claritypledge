/**
 * @file room-messages.ts
 * @description P1908: a message written in a breakout room's thread, said to the host wherever the host is and to the people in
 * that room. The chat list leaves thread replies out, so this listens to the chat's own message feed, which delivers every
 * message already. Which threads hold a message not seen yet is kept here, outside the call screen, so a minimised call
 * loses nothing. After a dropped connection the open rooms' threads are read once, in one request.
 */
import { useContext, useEffect, useRef, useSyncExternalStore } from 'react';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { listBody, type ChatMessage } from '@/app/data/chat-service';
import { listRepliesSince } from '@/app/data/chat-thread-replies';
import { getChatAuthors, type ChatAuthor } from '@/app/data/chat-ui-helpers';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { isThreadOnScreen, onThreadShown } from '@/app/pages/chat/threads-on-screen';
import { getFirstName } from '@/app/components/partners/utils';
import { serverNow, type BreakoutRoom } from '@/lib/calls/breakout';
import { whenVisible } from '@/lib/visible-poll';
import { clearThreadOpen } from '../call-thread-intent';
import { closeNoticesOfThread, sayInCall } from '../room/call-notices';
import { BREAKOUT_COPY } from './breakout-copy';

let unseen: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => unseen;
function setUnseen(next: ReadonlySet<string>) {
  unseen = next;
  listeners.forEach((l) => l());
}

/** The threads with a message this person has not seen: the dot on the call's Chat button. */
export const useUnseenRoomThreads = () => useSyncExternalStore(subscribe, read, read);

/** A read after a dropped connection begins this much before the last one: a message can be stored a little later than the
 *  time it carries. What was said already is known by its id. */
const OVERLAP_MS = 10_000;

/** What was heard in this opening of the rooms: read up to when, the room this person is in and since when, which messages. */
const nothing = () => ({ call: null as string | null, session: null as string | null, room: null as string | null, enteredAt: 0, since: 0, ids: new Set<string>() });
let heard = nothing();
/** Whose call it is about: another account in the same tab starts afresh. */
let heardBy: string | null = null;

/** The names read for authors the chat has not loaded, so that each is read once. */
const names = new Map<string, string>();

onThreadShown((rootId) => {
  closeNoticesOfThread(rootId);
  if (unseen.has(rootId)) setUnseen(new Set([...unseen].filter((r) => r !== rootId)));
});

/** Another call began. Exported for its tests too. */
export function forgetRoomMessages(call: string | null): void {
  heard = { ...nothing(), call };
  names.clear();
  if (unseen.size) setUnseen(new Set());
  clearThreadOpen();
}

/** A person's own words: not a transcript line, the mirror's answer or a line of the app's. */
const isPersons = (m: ChatMessage) => m.authorId !== null && !m.isDeleted && !m.isTranscription && !m.systemKind && m.kind !== 'agent';

function say(room: BreakoutRoom, rootId: string, message: ChatMessage, name: string) {
  if (isThreadOnScreen(rootId)) return;
  if (!unseen.has(rootId)) setUnseen(new Set(unseen).add(rootId));
  sayInCall({ id: `room-message:${message.id}`, kind: 'room-message', thread: rootId, text: BREAKOUT_COPY.roomMessage(room.name, name, listBody(message) || BREAKOUT_COPY.noWords) });
}

/** The rooms whose messages are this person's to hear: all of them for the host, their own for anyone else. */
const roomsHeard = (b: Breakouts) => b.copy?.rooms.filter((r) => r.rootId !== null && (b.isHost || b.room?.id === r.id)) ?? [];

interface Now { b: Breakouts; authors: Record<string, ChatAuthor> | undefined; me: string | null }

/** Tells of one message, once; `live`: this page still listens when a name had to be read. */
function tell(message: ChatMessage, { b, authors, me }: Now, live: () => boolean) {
  const { threadRootId: rootId, authorId: by } = message;
  const room = rootId ? roomsHeard(b).find((r) => r.rootId === rootId) : undefined;
  if (!rootId || !room || heard.ids.has(message.id)) return;
  heard.ids.add(message.id);
  if (!by || by === me || !isPersons(message)) return;
  const sayAs = (name: string | undefined) => {
    if (name) names.set(by, name);
    if (live()) say(room, rootId, message, name ? getFirstName(name) : BREAKOUT_COPY.someone);
  };
  const known = authors?.[by]?.name ?? names.get(by);
  if (known) sayAs(known);
  // A hidden page asks nothing (metered-services rule 3), and shows no notice either: it is said when the page is shown.
  else whenVisible(() => { if (live()) getChatAuthors([by]).then((rows) => sayAs(rows[0]?.name), () => sayAs(undefined)); });
}

/** The one read after the connection was lost. */
async function readMissed(conversationId: string, now: () => Now, live: () => boolean) {
  const { b } = now();
  const roots = roomsHeard(b).flatMap((r) => (r.rootId ? [r.rootId] : []));
  if (roots.length === 0) return;
  const began = serverNow();
  const from = b.isHost ? heard.since : Math.max(heard.since, heard.enteredAt);
  const rows = await listRepliesSince(conversationId, roots, new Date(from).toISOString());
  if (!live()) return;
  rows.forEach((m) => tell(m, now(), live));
  heard.since = Math.max(heard.since, began - OVERLAP_MS);
}

export function useRoomMessages(b: Breakouts, callId: string, conversationId: string, me: string | null): void {
  const chat = useContext(ChatContext);
  const now = useRef<Now>({ b, authors: chat?.authors, me });
  now.current = { b, authors: chat?.authors, me };
  const session = b.open ? (b.copy?.session ?? null) : null;
  const room = b.room?.id ?? null;
  const listen = chat?.subscribe;

  useEffect(() => {
    if (heard.call === callId && heardBy === me) return;
    forgetRoomMessages(callId);
    heardBy = me;
  }, [callId, me]);

  // Someone who comes into a room is not told what was written there before; that is so too for someone who lost the whole call
  // and comes back through the main room. A connection lost for a moment leaves them in the room, and they are told.
  useEffect(() => {
    if (!session || heard.room === room) return;
    heard.room = room;
    heard.enteredAt = serverNow();
  }, [session, room]);

  useEffect(() => {
    if (!session || !listen) return;
    let on = true;
    const live = () => on;
    let stopRead: () => void = () => undefined;
    const catchUp = () => {
      stopRead();
      stopRead = whenVisible(() => {
        // Not read: the next one starts from the same moment.
        readMissed(conversationId, () => now.current, live).catch(() => undefined);
      });
    };
    if (heard.session === session) catchUp(); // the call itself was lost and is back
    else {
      heard.session = session;
      heard.since = serverNow();
    }
    const stop = listen((e) => {
      if (e.type === 'resync') { if (!e.timer) catchUp(); }
      else if (e.type === 'message' && e.event.type === 'INSERT') tell(e.event.message, now.current, live);
    });
    return () => {
      on = false;
      stop();
      stopRead();
    };
  }, [session, listen, conversationId]);
}
