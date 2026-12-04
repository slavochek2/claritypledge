/**
 * @file call-screen-model.ts
 * @description P1711 D22, D24: what the call screen shows, computed from the call context so the components only render.
 * - `ringing`: the caller waits (Calling…, Ringing…), Cancel;
 * - `outcome`: declined, busy, no answer: Call again and Close;
 * - `refused`: the ring (or the microphone) was refused: the message and Close;
 * - `connecting`: answered, the engine joining or nobody else's tile yet;
 * - `direct` / `group`: in the call;
 * - `ended`: an abnormal end's message with OK (D24's end messages);
 * - `left` (P1777 D3): the person pressed Leave; Rejoin until the call has ended, and the way back.
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import { callBusy } from '@/app/contexts/call-context';
import type { ChatSummary } from '@/app/data/chat-service';
import { CALL_SCREEN_COPY, formatCallTimer } from '@/app/pages/chat/call/call-screen-copy';
import { endMessage } from '@/app/pages/chat/call/call-room-copy';
import { chatName, refusalMessage } from './call-ui-kit';

/** P1777 D3 copy (founder, 2026-12-04: "yes, say 'You left the call'"; the meeting form for events, as recommended). */
export const AFTER_LEAVE_COPY = {
  leftMeeting: 'You left the meeting',
  leftCall: 'You left the call',
  meetingEnded: 'This meeting has ended.',
  callEnded: 'This call has ended.',
  rejoin: 'Rejoin',
  backToEvent: 'Back to event',
  backToChat: 'Back to chat',
} as const; // [copy]

export type ScreenMode = 'ringing' | 'outcome' | 'refused' | 'connecting' | 'direct' | 'group' | 'ended' | 'left';

export interface ScreenModel {
  mode: ScreenMode;
  conversationId: string;
  chat: ChatSummary | undefined;
  name: string;
  /** Direct chats: End call; groups and events: Leave. */
  direct: boolean;
  /** Status under the name: Calling…, Ringing…, Connecting…, Reconnecting…, a timer, or an outcome. */
  status: string;
  /** The message of `refused` and `ended`. */
  message: string | null;
}

/** D18 (review round 1, Codex 14): a direct call's timer counts from the first moment this tab saw the other person in
 *  the call, not from the answer, so a slow connect does not open at 00:12. Kept per call for the page's life (the screen
 *  and the strip both read it, and a reconnect keeps it); one entry per direct call this tab joined. */
const connectedAt = new Map<string, number>();

/** When the timer counts from: the other person's arrival for a direct call, the start for a group call. */
function timerStart(ctx: CallContextValue, conversationId: string, othersHere: boolean, now: number): number | null {
  const id = ctx.direct.directCallId;
  if (id && ctx.direct.calls.get(id)?.call.answeredAt) {
    if (othersHere && !connectedAt.has(id)) connectedAt.set(id, now);
    return connectedAt.get(id) ?? null;
  }
  const running = ctx.running.get(conversationId);
  return running ? Date.parse(running.startedAt) : null;
}

const OUTCOME_TEXT = {
  declined: CALL_SCREEN_COPY.declined,
  busy: CALL_SCREEN_COPY.busy,
  no_answer: CALL_SCREEN_COPY.noAnswer,
} as const;

/** The caller's side of a direct call before it connects: ringing, an outcome, or a refusal. */
function outgoingModel(out: NonNullable<CallContextValue['direct']['outgoing']>, chats: readonly ChatSummary[]): ScreenModel {
  const chat = chats.find((c) => c.conversationId === out.conversationId);
  const base = { conversationId: out.conversationId, chat, name: chatName(chat), direct: true, message: null };
  if (out.phase === 'refused') return { ...base, mode: 'refused', status: '', message: refusalMessage(out.refusal) };
  if (out.phase === 'declined' || out.phase === 'busy' || out.phase === 'no_answer') {
    return { ...base, mode: 'outcome', status: OUTCOME_TEXT[out.phase] };
  }
  return { ...base, mode: 'ringing', status: out.phase === 'ringing' ? CALL_SCREEN_COPY.ringing : CALL_SCREEN_COPY.calling };
}

function leftModel(left: NonNullable<CallContextValue['left']>, chats: readonly ChatSummary[]): ScreenModel {
  const chat = chats.find((c) => c.conversationId === left.conversationId);
  const isEvent = chat?.kind === 'event';
  const message = left.ended ? (isEvent ? AFTER_LEAVE_COPY.meetingEnded : AFTER_LEAVE_COPY.callEnded) : isEvent ? AFTER_LEAVE_COPY.leftMeeting : AFTER_LEAVE_COPY.leftCall;
  return { conversationId: left.conversationId, chat, name: chatName(chat), direct: false, mode: 'left', status: '', message };
}

export function screenModel(ctx: CallContextValue, chats: readonly ChatSummary[], now: number): ScreenModel | null {
  const out = ctx.direct.outgoing;
  // Review round 4 (quality ratchet): the outgoing branch is its own helper.
  if (out) return outgoingModel(out, chats);
  const { call } = ctx;
  // P1777 D3: after Leave, until the person acts. A Rejoin that failed lands on the end message below instead.
  if (ctx.left && !callBusy(call.status)) return leftModel(ctx.left, chats);
  const id = ctx.conversationId ?? (call.status === 'failed' ? ctx.lastConversationId : null);
  if (!id) return null;
  const chat = chats.find((c) => c.conversationId === id);
  const direct = chat?.kind === 'dm';
  const base = { conversationId: id, chat, name: chatName(chat), direct };
  if (!callBusy(call.status)) {
    if (call.status === 'failed' && call.failure && !ctx.dismissed) {
      return { ...base, mode: 'ended', status: '', message: endMessage(call.failure, ctx.endReason) };
    }
    return null;
  }
  const others = call.tiles.filter((t) => !t.isLocal).length;
  if (call.status === 'joining' || (direct && others === 0 && call.status !== 'leaving')) {
    return { ...base, mode: 'connecting', status: CALL_SCREEN_COPY.connecting, message: null };
  }
  const start = timerStart(ctx, id, others > 0, now);
  const status = call.status === 'reconnecting' ? CALL_SCREEN_COPY.reconnecting : start !== null ? formatCallTimer(now - start) : '';
  return { ...base, mode: direct ? 'direct' : 'group', status, message: null };
}
