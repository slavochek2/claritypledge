/**
 * @file call-screen-model.ts
 * @description P1711 D22, D24: what the call screen shows, computed from the call context so the components only render.
 * - `ringing`: the caller waits (Calling…, Ringing…), Cancel;
 * - `outcome`: declined, busy, no answer: Call again and Close;
 * - `refused`: the ring (or the microphone) was refused: the message and Close; a too_many refusal with a time counts
 *   down to it, then offers Call again too (P1805 S4);
 * - `connecting`: answered, the engine joining or nobody else's tile yet;
 * - `direct` / `group`: in the call;
 * - `ended`: an abnormal end's message with OK (D24's end messages);
 * - `left` (P1777 D3): the person pressed Leave; Rejoin until the call has ended, and the way back. P1793: also a
 *   one-on-one whose connection was lost, saying so.
 * P1793: in a one-on-one the other person had joined, the one who stays sees the timer and a line saying the other left
 * or dropped, never "Connecting…" again.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { CallContextValue } from '@/app/contexts/call-context';
import { callBusy } from '@/app/contexts/call-context';
import type { ChatSummary } from '@/app/data/chat-service';
import { CALL_SCREEN_COPY, formatCallTimer, formatWaitLeft } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY, endMessage } from '@/app/pages/chat/call/call-room-copy';
import { chatName, refusalMessage } from './call-ui-kit';

/** P1777 D3 copy (founder, 2026-12-04: "yes, say 'You left the call'"; the meeting form for events, as recommended). */
export const AFTER_LEAVE_COPY = copyOf(() => ({
  leftMeeting: t`You left the meeting`,
  leftCall: t`You left the call`,
  meetingEnded: t`This meeting has ended.`,
  callEnded: t`This call has ended.`,
  rejoin: t`Rejoin`,
  backToEvent: t`Back to event`,
  backToChat: t`Back to chat`,
  hostYourOwn: t`Host your own meetings`, // P1809 (founder, 2026-12-15): shown to a guest's held account only
} as const)); // [copy]

export type ScreenMode = 'ringing' | 'outcome' | 'refused' | 'connecting' | 'direct' | 'group' | 'ended' | 'left';

export interface ScreenModel {
  mode: ScreenMode;
  conversationId: string;
  chat: ChatSummary | undefined;
  name: string;
  /** A one-on-one (direct) chat's call. */
  direct: boolean;
  /** Status under the name: Calling…, Ringing…, Connecting…, Reconnecting…, a timer, or an outcome. */
  status: string;
  /** The message of `refused` and `ended`. */
  message: string | null;
  /** P1920: a one-on-one departure is being held back for the call's end (`LEFT_HOLD_MS`): show no line, not a wait. */
  held?: boolean;
  /** `refused` only (P1805 S4): the refusal's wait is over, so Call again is offered next to Close. */
  canCallAgain?: boolean;
  /** `refused` only (P1805 S4): the countdown after the message, shown as a timer (not announced each second). */
  messageTimer?: string;
  /** `ended` and `refused` (P1892): the person's own hours are used up, said with the renewal date and the way to Usage. */
  ownHoursUsed?: boolean;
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

const OUTCOME_TEXT = copyOf(() => ({
  declined: CALL_SCREEN_COPY.declined,
  busy: CALL_SCREEN_COPY.busy,
  no_answer: CALL_SCREEN_COPY.noAnswer,
} as const));

/** The caller's side of a direct call before it connects: ringing, an outcome, or a refusal. */
function outgoingModel(out: NonNullable<CallContextValue['direct']['outgoing']>, chats: readonly ChatSummary[], now: number): ScreenModel {
  const chat = chats.find((c) => c.conversationId === out.conversationId);
  const base = { conversationId: out.conversationId, chat, name: chatName(chat), direct: true, message: null };
  if (out.phase === 'refused') return { ...base, mode: 'refused', status: '', ...refusedText(out, now), ownHoursUsed: out.refusal === 'share_used' };
  if (out.phase === 'declined' || out.phase === 'busy' || out.phase === 'no_answer') {
    return { ...base, mode: 'outcome', status: OUTCOME_TEXT[out.phase] };
  }
  return { ...base, mode: 'ringing', status: out.phase === 'ringing' ? CALL_SCREEN_COPY.ringing : CALL_SCREEN_COPY.calling };
}

/** P1805 S4: a too_many refusal that named a time counts down to it, then says so and allows Call again. Any other
 *  refusal, or one without a time (an older server), keeps its fixed message and Close only. */
function refusedText(
  out: NonNullable<CallContextValue['direct']['outgoing']>,
  now: number,
): { message: string; canCallAgain: boolean; messageTimer?: string } {
  if (out.refusal !== 'too_many' || out.retryAt === undefined) return { message: refusalMessage(out.refusal), canCallAgain: false };
  const left = out.retryAt - now;
  return left > 0
    ? { message: CALL_SCREEN_COPY.tooManyLead, messageTimer: CALL_SCREEN_COPY.tooManyWait(formatWaitLeft(left)), canCallAgain: false }
    : { message: CALL_SCREEN_COPY.tooManyReady, canCallAgain: true };
}

/** Whether the call they left is known to be over. P1809: a guest who pressed Leave is out of the meeting, so their tab sees no running
 *  call whether or not it goes on: never "ended". Rejoin goes to the meeting link, which says what is true. */
export function leftIsOver(left: NonNullable<CallContextValue['left']>, held: boolean): boolean {
  return left.ended && (!held || left.lost);
}

function leftModel(left: NonNullable<CallContextValue['left']>, chats: readonly ChatSummary[], held: boolean): ScreenModel {
  const chat = chats.find((c) => c.conversationId === left.conversationId);
  const isEvent = chat?.kind === 'event' || chat?.kind === 'circle' || held; // (a guest's only call is a meeting, and once they left, it is off their list) P1809 D8: a meeting chat reads "You left the meeting" like an event
  const stillOn = left.lost ? ROOM_CALL_COPY.ends.connection_lost : isEvent ? AFTER_LEAVE_COPY.leftMeeting : AFTER_LEAVE_COPY.leftCall;
  const message = leftIsOver(left, held) ? (isEvent ? AFTER_LEAVE_COPY.meetingEnded : AFTER_LEAVE_COPY.callEnded) : stillOn;
  return { conversationId: left.conversationId, chat, name: chatName(chat), direct: false, mode: 'left', status: '', message };
}

export function screenModel(ctx: CallContextValue, chats: readonly ChatSummary[], now: number): ScreenModel | null {
  const out = ctx.direct.outgoing;
  // Review round 4 (quality ratchet): the outgoing branch is its own helper.
  if (out) return outgoingModel(out, chats, now);
  const { call } = ctx;
  // P1918: answered, and asking whether the call is recorded before it joins: the same screen as while it joins.
  if (ctx.opening && !callBusy(call.status)) {
    const chat = chats.find((c) => c.conversationId === ctx.opening);
    return { conversationId: ctx.opening, chat, name: chatName(chat), direct: true, mode: 'connecting', status: CALL_SCREEN_COPY.connecting, message: null };
  }
  // P1777 D3: after Leave, until the person acts. A Rejoin that failed lands on the end message below instead.
  if (ctx.left && !callBusy(call.status)) return leftModel(ctx.left, chats, ctx.held === true);
  const id = ctx.conversationId ?? (call.status === 'failed' ? ctx.lastConversationId : null);
  if (!id) return null;
  const chat = chats.find((c) => c.conversationId === id);
  const direct = chat?.kind === 'dm';
  const base = { conversationId: id, chat, name: chatName(chat), direct };
  if (!callBusy(call.status)) {
    if (call.status === 'failed' && call.failure && !ctx.dismissed) {
      return { ...base, mode: 'ended', status: '', message: endMessage(call.failure, ctx.endReason, !!chat && !ctx.held, ctx.removedByHost === true), ownHoursUsed: call.failure === 'share_used' };
    }
    return null;
  }
  return inCallModel(ctx, base, now);
}

/** P1920: how long the line for a one-on-one the other person left waits for the call's end to arrive. The end comes by
 *  the call row's realtime change, which can land after the media room's leave; the two-person browser test on TEST
 *  checks that it lands inside this wait. A page reload (D2) shows the line this much later. */
export const LEFT_HOLD_MS = 5000;

/** P1793: the line for the person who stays in a one-on-one the other person had joined (the timer started): they left
 *  or dropped, and the call goes on. Null otherwise. Review round 1 (Opus 1, Opus 3): only a departure this join saw
 *  (a join back into a call nobody is in says nothing of why), and never while this tab is the one reconnecting (the
 *  engine unwinds everyone else until it is back). */
function stayerLine(ctx: CallContextValue, direct: boolean, others: number, name: string, now: number): string | null | 'held' {
  const { call } = ctx;
  const gone = call.remoteGone;
  const directId = ctx.direct.directCallId;
  if (!direct || others > 0 || !gone || call.status !== 'in-call' || directId === null || !connectedAt.has(directId)) return null;
  // P1920: a one-on-one the other person left on purpose has almost always been ended by them, and that end reaches this
  // tab by another road (the call row) a moment after the media room says they left. Their leaving is held back until
  // then, so the end is read first and "left the call" never shows on the way. A dropped connection is not held.
  if (!gone.dropped && now - gone.at < LEFT_HOLD_MS) return 'held';
  return (gone.dropped ? CALL_SCREEN_COPY.otherDropped : CALL_SCREEN_COPY.otherLeft)(name);
}


/** In the call (or joining it): connecting, or the call with its timer. Split from screenModel (quality ratchet). */
function inCallModel(ctx: CallContextValue, base: Omit<ScreenModel, 'mode' | 'status' | 'message'>, now: number): ScreenModel {
  const { call } = ctx;
  const others = call.tiles.filter((t) => !t.isLocal).length;
  const line = stayerLine(ctx, base.direct, others, base.name, now);
  // P1920: while a departure is held, the call stays as it was (timer, no line), not "Connecting".
  const message = line === 'held' ? null : line;
  if (call.status === 'joining' || (base.direct && others === 0 && call.status !== 'leaving' && line === null)) {
    return { ...base, mode: 'connecting', status: CALL_SCREEN_COPY.connecting, message: null };
  }
  const start = timerStart(ctx, base.conversationId, others > 0, now);
  const status = call.status === 'reconnecting' ? CALL_SCREEN_COPY.reconnecting : start !== null ? formatCallTimer(now - start) : '';
  return { ...base, mode: base.direct ? 'direct' : 'group', status, message, ...(line === 'held' && { held: true }) };
}
