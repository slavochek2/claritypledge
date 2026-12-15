/**
 * @file use-call-end-notices.ts
 * @description P1711 (founder, 2026-11-26), what each person is told when a call ends:
 * - the other person hung up a direct call (or the server ended it as the last one there): the end tone and "The call has
 *   ended." (this replaces D23's silent close; an hour or budget end keeps its own message with OK);
 * - "Stop with the call": when this person's call ends by any route, the transcript they started in that call's chat stops
 *   too, and they are told where its text will appear. A transcript already running when the call came up (started from the
 *   event page, say) goes on, since the founder's rule is the transcript started in that call (review, Codex 2). A start
 *   pressed on the call screen that only begins after the call ended is stopped as it begins (review, Codex 1), unless the
 *   press opened the first-time box or failed. In a direct call, someone who was not recording but saw the other person's
 *   transcribing line appear after the call's first read of it is told the same, since that person's tab stops it as the
 *   call ends for both. A group call goes on for the others, so only the person leaving hears about their own transcript.
 * Both use one toast id. The person left behind keeps "The call has ended." as the title, with the transcript line under it
 * (review, Codex 4), so the founder's words for the partner are never replaced.
 *
 * Ending the transcript from a hidden tab: the End is one request per person recording, at most 2 per direct call, and it
 * stops the recording's chunk uploads, which the hidden-tab exception would otherwise let run on (Cost Budget, review
 * Codex 3).
 */
import { useContext, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { playEndTone } from '@/lib/calls/call-sounds';
import type { ChatCallEndReason } from '@/app/data/chat-calls';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY, INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { useRoomCall } from './call-context';
import { useRoomCapture, type RoomCaptureContextValue } from './room-capture-context';
import { capturingInChat, startingInChat } from './capture-in-chat';

const END_TOAST = 'call-end';
/** How long after the call ended a start pressed in it may still arrive (the seat check and room setup take about a second). */
const LATE_START_MS = 30_000;

/** When "The call has ended." was shown for this call, so a transcript notice goes under it rather than over it while it
 *  is still on screen (review round 73, Codex 4, Gemini 3: once it is gone, a late notice stands on its own). */
let otherEndedAt: number | null = null;
/** A transcript start pressed on the call screen (Transcribe or Join), not yet running. `id` tells one press from the next,
 *  so a seen check answers only for its own press (review round 19, Codex 3). */
let startPressed: { conversationId: string; at: number; id: number } | null = null;
let pressCount = 0;
/** The chat of the call being tracked (joining to leaving), so a start pressed in that chat itself is the call's too. */
let callChat: string | null = null;
/** The chat whose call ended while a start pressed in it was still outstanding (the press is kept in `startPressed`). */
let pressOutlivedCall: string | null = null;

/** When the transcript line was shown on its own for this call's end, before "The call has ended." (the call's way out began
 *  before the hang-up was known), so that title keeps the line under it (review round 71, Codex 2). Only while that line is
 *  still on screen: an earlier call's line, long gone, is not this end's (review round 72, Gemini 5). */
let transcriptToldAt: number | null = null;
/** How long a notice stays on screen (the Toaster's `duration` in src/components/ui/sonner.tsx). */
const NOTICE_MS = 3_000;
const onScreen = (at: number | null): boolean => at !== null && Date.now() - at < NOTICE_MS;

/** One end notice, replacing the one up. The line under it is always given, empty or not: the Toaster merges an update into
 *  the notice still up, so a left-out line would keep the earlier one (review round 73, Codex 3). */
function endNotice(title: string, line: string | undefined): void {
  toast(title, { id: END_TOAST, description: line });
}

/** P1809: this tab's person is a guest: the chat the transcript goes to is closed to them once the call is over.
 *  About the person, not the call, so the reset below (run as each call starts) leaves it alone. */
let guestHere = false;
const stoppedLine = () => (guestHere ? CALL_SCREEN_COPY.transcriptStoppedGuest : CALL_SCREEN_COPY.transcriptStopped);

/** The other person ended this tab's direct call (D23). */
export function announceOtherEnded(reason: ChatCallEndReason | null): void {
  playEndTone();
  if (reason === 'hour' || reason === 'budget') return;
  otherEndedAt = Date.now();
  const told = onScreen(transcriptToldAt);
  transcriptToldAt = null;
  endNotice(INCOMING_COPY.ended, told ? stoppedLine() : undefined);
}

/** Transcribe or Join was pressed in this call's chat, on the call screen or in the chat: noted through
 *  `noteChatTranscribeStart` once the chat's action takes the press (review round 20, Codex 1). */
export function noteCallTranscribeStart(conversationId: string): number {
  startPressed = { conversationId, at: Date.now(), id: ++pressCount };
  pressOutlivedCall = null; // a fresh press, made while it can still be the call's
  return startPressed.id;
}

/** The chat's own Transcribe or Join line was pressed: during this chat's call it is the call's start, so one that only
 *  begins after a hang-up during the seen check is stopped as it begins (review round 7, Codex 3). Returns the press noted,
 *  for the seen check to hand back to `dropStartAfterCallEnded`, or null when it is no call's start. Pressed with no call up
 *  in this chat, it is a start of its own: a press from an ended call still in its check is withdrawn, so that check starts
 *  nothing and this one is not stopped as the call's late start (review round 19, Codex 3). */
export function noteChatTranscribeStart(conversationId: string): number | null {
  if (callChat !== conversationId) {
    withdrawCallTranscribeStart(conversationId);
    return null;
  }
  noteCallTranscribeStart(conversationId);
  return startPressed?.id ?? null;
}

/** The press did not start a transcript (the first-time box opened instead, or the start failed): a later, deliberate start
 *  in this chat is not caught as the call's late start (review round 2: Codex 2, Gemini 3, GLM 1). True when a press was
 *  withdrawn, so the first-time box can note it again on Confirm. */
export function withdrawCallTranscribeStart(conversationId: string): boolean {
  if (startPressed?.conversationId !== conversationId) return false;
  startPressed = null;
  if (pressOutlivedCall === conversationId) pressOutlivedCall = null;
  return true;
}

/** The seen check answered after the call this press belonged to had ended: the start is dropped (and the press withdrawn)
 *  rather than begun and stopped at once, so a tab hidden by then opens no room (review round 8, Codex 1). False while no
 *  call ended since the press, and once a new call in that chat has taken the press as its own. `press`, from
 *  `noteChatTranscribeStart`: null, a press that was no call's start, is never dropped; a number is dropped too once a later
 *  press (or a withdrawal) has replaced it, so only the latest press can start (review round 19, Codex 3). Left out, any
 *  press noted for this chat answers. */
export function dropStartAfterCallEnded(conversationId: string, press?: number | null): boolean {
  if (press === null) return false;
  if (press !== undefined && startPressed?.id !== press) return true;
  if (pressOutlivedCall !== conversationId || startPressed?.conversationId !== conversationId) return false;
  withdrawCallTranscribeStart(conversationId);
  return true;
}

/** Test seam: module state is per page load, so each test starts from a fresh one (review round 2: Gemini 4, GLM 6). */
export function resetCallEndNotices(): void {
  otherEndedAt = null;
  transcriptToldAt = null;
  startPressed = null;
  callChat = null;
  pressOutlivedCall = null;
}

/** `shown`: "The call has ended." is up for this call's end, so the transcript line goes under it. */
function transcriptStoppedNotice(shown: boolean): void {
  transcriptToldAt = shown ? null : Date.now();
  if (shown) endNotice(INCOMING_COPY.ended, stoppedLine());
  else endNotice(stoppedLine(), undefined);
}

function stopCapture(c: RoomCaptureContextValue): void {
  if (!c.roomId) return;
  c.endMyCapture(c.roomId).catch((err) => console.error('[calls] stopping the transcript with the call failed:', err));
}

/** From joining until the way out begins: the call's chat is still the one to compare with. `leaving` is not in it: the call
 *  ends as its way out begins, so a start that opens while the release runs is that call's late start, never a call's own
 *  (review round 54, Codex 1, Gemini 2). */
const TRACKED = new Set(['joining', 'in-call', 'reconnecting']);
const UP = new Set(['in-call', 'reconnecting', 'leaving']);

interface Seen {
  conversationId: string;
  eventId: string | null;
  direct: boolean;
  otherTranscribing: boolean;
  /** This person's transcript was already running in the chat when the call came up: it is not the call's to stop. Cleared
   *  once that transcript stops during the call, so one started after it is the call's (review round 2: Codex 3, Gemini 1). */
  ownBefore: boolean;
  /** The other person's transcript was running at the call's first read of the transcribing line: it does not stop with the
   *  call either. `null` until that read answers, and then counted as running before, since nothing is known (Codex 4). */
  otherBefore: boolean | null;
}

/** `ownLive`: this person's transcript here is running, or a start of it is underway (a start pressed before the call that
 *  arrives during it is still the one from before, review round 3, GLM 1). */
type SeenNow = Omit<Seen, 'ownBefore' | 'otherBefore'> & { ownLive: boolean; liveRead: boolean };

/** What to remember for this render of a call that is still tracked; `null` keeps what was seen. */
function nextSeen(last: Seen | null, now: SeenNow): Seen | null {
  const { ownLive, liveRead, ...seen } = now;
  const same = last?.conversationId === now.conversationId;
  // The direct flag clears on the way out, and can clear one render before the status leaves the call, as the other
  // person's hang-up lands: what was seen in the call is kept (review, Gemini 1).
  if (same && last.direct && !now.direct) return null;
  const firstRead = liveRead ? now.otherTranscribing : null;
  if (same) return { ...seen, ownBefore: last.ownBefore && ownLive, otherBefore: last.otherBefore ?? firstRead };
  return { ...seen, ownBefore: ownLive, otherBefore: firstRead };
}

/** The call ended: stop what it started, and say so. */
function onCallEnded(ended: Seen, c: RoomCaptureContextValue): { lateStart: { seen: Seen; shownAt: number | null } | null; stopped: boolean } {
  const shownAt = otherEndedAt;
  otherEndedAt = null;
  const shown = onScreen(shownAt);
  if (capturingInChat(c, ended.conversationId, ended.eventId)) {
    // Only this chat's press: one kept for an earlier call's chat is still a start to drop (review round 11, Codex 1).
    if (startPressed?.conversationId === ended.conversationId) startPressed = null;
    // Stopped by the person already, its last audio still saving: the call stops nothing, so it says nothing either
    // (review round 28, Codex 4).
    if (ended.ownBefore || c.stopping) return { lateStart: null, stopped: false };
    stopCapture(c);
    transcriptStoppedNotice(shown);
    return { lateStart: null, stopped: true };
  }
  if (ended.direct && ended.otherTranscribing && ended.otherBefore === false) transcriptStoppedNotice(shown);
  // A start still opening in this chat as the call ended, and not one from before the call: whatever started it (the chat's
  // own Transcribe or Join, the event page), it is the call's late start, as a call-screen press is (review round 4, Codex 1).
  if (!ended.ownBefore && startingInChat(c, ended.conversationId, ended.eventId)) {
    startPressed = { conversationId: ended.conversationId, at: Date.now(), id: ++pressCount };
  }
  const pressed = startPressed;
  const late = !!pressed && pressed.conversationId === ended.conversationId && Date.now() - pressed.at < LATE_START_MS;
  // The press stays noted, so the late start is caught only while nothing has withdrawn it. `shown`: the late start's
  // notice goes under "The call has ended." if that was this call's end. A press kept for an earlier call's chat stays
  // too (review round 6, Codex 1). A press still noted here, of any age, is one whose seen check has not answered (a start
  // that began clears it, one that failed or opened the box withdrew it), so its start is dropped when the check answers
  // (review round 9, Codex 1); only one within the window is also watched as a late start.
  if (pressed?.conversationId === ended.conversationId) pressOutlivedCall = ended.conversationId;
  return { lateStart: late ? { seen: ended, shownAt } : null, stopped: false };
}

/** `opened`: the late start was seen opening, so its return to nothing means it failed (review round 5, Gemini 1, Codex 1).
 *  `shownAt`: when "The call has ended." was shown for that call, if it was. */
interface LateStart {
  seen: Seen;
  shownAt: number | null;
  until: number;
  opened: boolean;
}

/** A new call: nothing said or pressed in an earlier one carries over, except an earlier call's start that is still opening.
 *  In another chat it is stopped as it begins whatever call is up then (review round 5, Codex 2); in this same chat this
 *  call takes it as its own, so it stops with this call (review round 6, Codex 2). Its press is kept either way, so a start
 *  still in its seen check when this call also ends is caught at that end (review round 7, Codex 2). True when this call
 *  takes it. */
function carryOverLateStart(ref: { current: LateStart | null }, conversationId: string): boolean {
  const pending = ref.current;
  const open = !!pending && Date.now() <= pending.until;
  const keep = open && pending.seen.conversationId !== conversationId;
  const pressed = startPressed;
  const outlived = pressOutlivedCall;
  resetCallEndNotices();
  if (open && pressed?.conversationId === pending.seen.conversationId) {
    // Taken by this call, the press counts from now, so this call's own end still finds it within the late-start window
    // (review round 8, Codex 3); kept for another chat's call, it stays a start to drop.
    startPressed = keep ? pressed : { ...pressed, at: Date.now() };
    if (keep && outlived === pressed.conversationId) pressOutlivedCall = outlived;
  } else if (outlived && pressed?.conversationId === outlived) {
    // A press older than the window whose seen check is still out: kept for another chat's call, so its start is still
    // dropped; taken as this call's own in its own chat (review round 10, Gemini 2), and said so, so a start already
    // underway does not count as one from before this call (review round 12, Codex 1). A transcript already running there
    // never reaches this: the in-call effect above clears the press first (review round 13, Gemini 1).
    const own = outlived === conversationId;
    startPressed = own ? { ...pressed, at: Date.now() } : pressed;
    if (!own) pressOutlivedCall = outlived;
    if (!keep) ref.current = null;
    return own;
  }
  if (!keep) ref.current = null;
  // Only while its press is still noted: one withdrawn since (dropped, failed, the box opened) leaves an unrelated start in
  // that chat its own (review round 13, Codex 1).
  return open && !keep && pressed?.conversationId === pending?.seen.conversationId;
}

/** An open late start in this chat that a call joining it now (not yet seen) takes as its own. While it is open, the
 *  transcript cannot have been running there before this render: the late-start effect would have stopped it. */
function lateStartTakenBy(late: LateStart | null, seenNow: Seen | null, conversationId: string): boolean {
  return !!late && late.seen.conversationId === conversationId && Date.now() <= late.until &&
    seenNow?.conversationId !== conversationId;
}

/** A call joining this chat takes the late start pending here; one already live has arrived, so its press is done with. */
function takeLateStart(ref: { current: LateStart | null }, seenNow: Seen | null, conversationId: string, live: boolean): boolean {
  if (seenNow?.conversationId === conversationId) return false;
  const takes = carryOverLateStart(ref, conversationId);
  if (takes && live && startPressed?.conversationId === conversationId) startPressed = null;
  return takes;
}

/** After a call ended: its own late start, or else an earlier call's still pending in another chat (review round 6, Codex 1). */
function nextLateStart(prior: LateStart | null, late: { seen: Seen; shownAt: number | null } | null, ended: Seen, opened: boolean): LateStart | null {
  if (late) return { ...late, until: Date.now() + LATE_START_MS, opened };
  const keepPrior = !!prior && prior.seen.conversationId !== ended.conversationId && Date.now() <= prior.until;
  return keepPrior ? prior : null;
}

/** The tracked call ended: what it started stops, and a start it left opening is watched. Returns the ended call when it
 *  stopped this person's transcript, else null. */
function endSeenCall(seen: { current: Seen | null }, lateStart: { current: LateStart | null }, c: RoomCaptureContextValue): Seen | null {
  const ended = seen.current;
  if (!ended) return null;
  seen.current = null;
  const { lateStart: late, stopped } = onCallEnded(ended, c);
  // Already opening as the call ended counts as seen opening: the effect below runs only when that changes.
  const opened = startingInChat(c, ended.conversationId, ended.eventId);
  lateStart.current = nextLateStart(lateStart.current, late, ended, opened);
  return stopped ? ended : null;
}

/** Mounted once, inside the call provider and the chat provider (chat-layer.tsx). */
export function useTranscriptStopsWithCall(): void {
  const ctx = useRoomCall();
  const capture = useRoomCapture();
  const chats = useContext(ChatContext)?.chats;
  // An event chat's capture may have been started from the event page, where it knows the event and not the chat.
  const eventIdOf = (id: string) => chats?.find((c) => c.conversationId === id)?.event?.id ?? null;
  const held = ctx?.held === true;
  useEffect(() => {
    guestHere = held; // before the effects below, which say it
  }, [held]);
  const status = ctx?.call.status ?? 'idle';
  const conversationId = ctx?.conversationId ?? null;
  const direct = !!ctx?.direct.directCallId;
  const otherTranscribing = !!ctx?.live && !ctx.live.iAmRecording;
  // The provider reads the line only once the call is up: while joining, its `null` is "not read yet" (review round 3, Codex 1).
  const liveRead = UP.has(status) && ctx?.live !== undefined;
  // Read when the call ends, not as dependencies: the capture's level and upload changes must not re-run the effect.
  const latest = useRef({ capture, eventIdOf });
  const seen = useRef<Seen | null>(null);
  const leftCall = useRef<Seen | null>(null); // the call ended as its way out began, until the next call or idle
  const lateStart = useRef<LateStart | null>(null);
  useEffect(() => {
    latest.current = { capture, eventIdOf };
  });
  // A start pressed in the call that has arrived is no longer pending, so a later, deliberate start is never caught. Also an
  // effect input below: a transcript that predates the call and stops during it no longer exempts the next one.
  const liveInCall = TRACKED.has(status) && !!conversationId && capturingInChat(capture, conversationId, eventIdOf(conversationId));
  // Also an input: a start underway when the call came up that then fails no longer exempts a later one.
  const startingInCall = TRACKED.has(status) && !!conversationId && startingInChat(capture, conversationId, eventIdOf(conversationId));
  useEffect(() => {
    if (!liveInCall || startPressed?.conversationId !== conversationId) return;
    // Except the late start of a call just ended in this chat that arrives as the next call there joins: that call takes it
    // below, press and all, so it stops with that call (review round 55, Codex 1).
    if (lateStartTakenBy(lateStart.current, seen.current, conversationId)) return;
    startPressed = null;
  }, [liveInCall, conversationId]);
  // The transcript the way out stopped is gone once the capture in that chat is: a transcript started there after it,
  // before a call in that chat joins straight from the way out, is a new one, not the one stopped (review round 55, Codex 2).
  useEffect(() => {
    const left = leftCall.current;
    if (!left || status !== 'leaving') return;
    const c = latest.current.capture;
    if (!capturingInChat(c, left.conversationId, left.eventId) && !startingInChat(c, left.conversationId, left.eventId)) {
      leftCall.current = null;
    }
  });
  // A start opening during the call that came to nothing failed, wherever it was started from (the event page withdraws
  // nothing), so its press does not become this call's late start when it ends (review round 15, Gemini 2). Judged from the
  // capture itself, not from the call: a start failing in the same render the call ends is withdrawn too, before the end
  // effect below reads the press (review round 16, Codex 1), while one still opening as the call ends is left to it.
  const openedInCall = useRef<string | null>(null);
  useEffect(() => {
    if (startingInCall) {
      openedInCall.current = conversationId;
      return;
    }
    const opened = openedInCall.current;
    openedInCall.current = null;
    if (!opened) return;
    const { capture: c, eventIdOf: eventOf } = latest.current;
    const ev = eventOf(opened);
    if (!startingInChat(c, opened, ev) && !capturingInChat(c, opened, ev)) withdrawCallTranscribeStart(opened);
  }, [startingInCall, status, conversationId]);

  const lastStatus = useRef(status);
  useEffect(() => {
    const was = lastStatus.current;
    lastStatus.current = status;
    // The way out has begun: the call's own audio has stopped, so this person's transcript stops now, not once the release
    // lands on idle, which can take seconds (review round 53, Codex 2). What was seen before it still decides. Only a
    // transcript this end actually stopped is kept for a switch back into the same chat (review round 54, Codex 3).
    if (status === 'leaving') {
      leftCall.current = endSeenCall(seen, lateStart, latest.current.capture) ?? leftCall.current;
      callChat = null;
      return;
    }
    if (TRACKED.has(status)) {
      if (!conversationId) return;
      // A switch in the same chat joins straight from its way out: the call that just left is the one ended here.
      const left = leftCall.current;
      leftCall.current = null;
      // A switch leaves the old call and joins the next with no idle render between them (the engine's idle and the
      // new join land in one update), so the old call ends here (review round 29, Codex 1). The engine joins only from
      // idle, so any move into joining is a new call, whichever status was rendered last (round 30, Gemini 1).
      const ended = seen.current && (seen.current.conversationId !== conversationId || (status === 'joining' && was !== 'joining'))
        ? seen.current : null;
      const stopped = (ended ? endSeenCall(seen, lateStart, latest.current.capture) : null) ?? left;
      const eventId = latest.current.eventIdOf(conversationId);
      const c = latest.current.capture;
      const takesLateStart = takeLateStart(lateStart, seen.current, conversationId, capturingInChat(c, conversationId, eventId));
      callChat = conversationId;
      // The transcript the switch just stopped in this chat still reads as running in this render, and it is the old
      // call's, not one from before the next call, so that call's end stops it if this stop did not (round 30, Gemini 3).
      const ownLive = stopped?.conversationId !== conversationId &&
        (capturingInChat(c, conversationId, eventId) || startingInChat(c, conversationId, eventId));
      const next = nextSeen(seen.current, { conversationId, eventId, direct, otherTranscribing, ownLive, liveRead });
      if (next) seen.current = takesLateStart ? { ...next, ownBefore: false } : next;
      return;
    }
    callChat = null;
    leftCall.current = null;
    endSeenCall(seen, lateStart, latest.current.capture);
  }, [status, conversationId, direct, otherTranscribing, liveRead, liveInCall, startingInCall]);

  // A start pressed in the call that begins only after it ended (review, Codex 1): stopped as it begins, unless the press was
  // withdrawn since (the first-time box opened, or the start failed).
  const lateChat = lateStart.current?.seen.conversationId ?? '';
  const lateEvent = lateStart.current?.seen.eventId ?? null;
  const live = capturingInChat(capture, lateChat, lateEvent);
  const opening = startingInChat(capture, lateChat, lateEvent);
  // A late start that opened and then came to nothing failed, wherever it was started from (the event page withdraws
  // nothing): a later, deliberate start in that chat is not the call's (review round 5, Gemini 1, Codex 1).
  useEffect(() => {
    const late = lateStart.current;
    if (!late) return;
    // Read for this record's own chat: the effect above can replace the record in the same commit, after `opening` and
    // `live` were read for the one it replaced (review round 15, Codex 2).
    const c = latest.current.capture;
    const lateLive = capturingInChat(c, late.seen.conversationId, late.seen.eventId);
    if (startingInChat(c, late.seen.conversationId, late.seen.eventId)) late.opened = true;
    else if (late.opened && !lateLive) {
      lateStart.current = null;
      withdrawCallTranscribeStart(late.seen.conversationId);
    }
    // lateChat: the render after the call ended is the first to read the late start's chat, so it is checked then too.
  }, [opening, live, lateChat]);
  useEffect(() => {
    const late = lateStart.current;
    // As above: the capture is matched to the record read now, not to the one this render read (review round 15, Codex 2).
    if (!late || !capturingInChat(latest.current.capture, late.seen.conversationId, late.seen.eventId)) return;
    lateStart.current = null;
    const pressed = startPressed;
    // Only that chat's press: one made since for another chat's call stays noted for that call (review round 14, Codex 1).
    if (pressed?.conversationId === late.seen.conversationId) startPressed = null;
    // A call up again in that same chat makes the start that call's own; a call in another chat does not (Codex 2).
    const backInThatChat = TRACKED.has(status) && conversationId === late.seen.conversationId;
    if (Date.now() > late.until || backInThatChat || pressed?.conversationId !== late.seen.conversationId) return;
    stopCapture(latest.current.capture);
    // "The call has ended." may have come after the call ended, while this start was still opening (review round 72, Codex 3);
    // the line goes under it only while it is still up (review round 73, Codex 4).
    transcriptStoppedNotice(onScreen(late.shownAt) || onScreen(otherEndedAt));
  }, [live, status, conversationId]);
}
