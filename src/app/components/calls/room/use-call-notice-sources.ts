/**
 * @file use-call-notice-sources.ts
 * @description P1857 round 9, D113: what the call's notices are told (call-notices.ts): a "Remind roles" press (round 7,
 * D99) and a message that arrives while the chat is closed (P1767). Not now is in use-not-now.ts, the round's end in
 * use-listening-round-events.ts, people in use-people-notices.ts.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import type { ChatSummary } from '@/app/data/chat-service';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-types';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { listPreview } from '@/app/pages/chat/chat-preview';
import type { RoomGame } from '../use-call-listening-wiring';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { BREAKOUT_COPY } from '../breakout/breakout-copy';
import { useRoomEnding } from '../breakout/use-seconds-left';
import { closeNoticesOf, rewordNotice, sayInCall } from './call-notices';
import { firstNameOf, reminderLine } from './remind-roles';

let reminders = 0;

/** To the two in the round "{name} reminds you both of your roles.", to everyone else who reminds whom, to the person who
 *  pressed "Reminder sent.". The bell's mark on the picture has its own, shorter time (use-listening-sync.ts). */
export function useReminderNotice(game: Pick<RoomGame, 'listening' | 'authorNames'>, userId: string): void {
  const { activeRound, ringingUserId } = game.listening;
  const round = activeRound?.status === 'active' ? activeRound : null;
  const line = round && ringingUserId ? reminderLine(round, ringingUserId, userId, firstNameOf(game.authorNames)) : null;
  useEffect(() => {
    if (line) sayInCall({ id: `reminder:${++reminders}`, kind: 'reminder', text: line });
  }, [line]);
  // A round that is over has no roles to keep to.
  const running = round !== null;
  useEffect(() => { if (!running) closeNoticesOf('reminder'); }, [running]);
}

/** The end it was said of, kept here: a call minimised and opened again does not say it twice. */
let endingSaid: number | null = null;

/** P1908: said once to someone in a breakout room, as its last seconds begin; gone with the room. */
export function useRoomsEndingNotice(b: Breakouts | undefined): void {
  const end = useRoomEnding(b);
  useEffect(() => {
    if (end === null) closeNoticesOf('rooms-ending');
    else if (endingSaid !== end) {
      endingSaid = end;
      sayInCall({ id: `rooms-ending:${end}`, kind: 'rooms-ending', text: BREAKOUT_COPY.lastLine });
    }
  }, [end]);
}

/** The id of the message that last raised the unread count; null once the chat is read or open. */
function useArrivedMessage(chat: ChatSummary | undefined, chatOpen: boolean): string | null {
  const [arrived, setArrived] = useState<string | null>(null);
  const conversationId = chat?.conversationId ?? null;
  const unread = chat?.unreadCount ?? 0;
  const lastId = chat?.lastMessage?.id ?? null;
  const seen = useRef({ conversationId, unread });
  useEffect(() => {
    const before = seen.current;
    seen.current = { conversationId, unread };
    if (chatOpen || unread === 0 || before.conversationId !== conversationId) { setArrived(null); return; }
    if (unread > before.unread) setArrived(lastId);
  }, [conversationId, unread, lastId, chatOpen]);
  return arrived !== null && arrived === lastId ? arrived : null;
}

/** The Chat button's number stays after the notice goes. */
export function useMessageNotice(chat: ChatSummary | undefined, chatOpen: boolean): void {
  const userId = useContext(ChatContext)?.userId ?? null;
  const arrived = useArrivedMessage(chat, chatOpen);
  const last = chat?.lastMessage;
  // A round's own line in the chat is not a message from someone: the round itself is already on the call screen. Nor is a
  // breakout room's thread (P1908): the invitation says it, and opening six rooms would say it six times.
  const isMessage = Boolean(last) && !last?.isDeleted && !isListeningRoundSystemKind(last?.systemKind) && last?.systemKind !== 'breakout_room';
  const line = chat && arrived && isMessage ? listPreview(chat, userId) : null;
  const text = line ? `${line.prefix}${line.text}` : null;
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (!text) { closeNoticesOf('message'); return; }
    const id = `message:${arrived}`;
    // Said once: words that change later (its author's name) do not bring back a notice that is gone.
    if (said.current === id) rewordNotice(id, text);
    else { said.current = id; sayInCall({ id, kind: 'message', text }); }
  }, [text, arrived]);
}
