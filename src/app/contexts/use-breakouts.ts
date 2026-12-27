/**
 * @file use-breakouts.ts
 * @description P1908: this person's side of the call's breakout rooms, wherever the call is shown. It reads the copy on the
 * call's row, moves this page when the host or the clock says so, and holds what waits for an answer (the invitation, "back
 * in the main room", a room asking for help). No polling: one timer to the rooms' own end.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { CallPlace, RoomGoneAnswer, UseCall } from '@/lib/calls/use-call';
import type { ChatCall } from '@/app/data/chat-calls';
import { askBreakoutHelp, dismissBreakoutPrompt, tellServerLeft } from '@/app/data/call-breakouts';
import { breakoutOpen, deadlineOf, roomOf, serverNow, type Breakout, type BreakoutRoom } from '@/lib/calls/breakout';

export interface Breakouts {
  /** The latest copy, also after the rooms closed (the next setup starts from it); null when the call never had rooms. */
  copy: Breakout | null;
  open: boolean;
  /** This page's own pass in the open rooms, which a Leave names; null while a move asks for the next one. */
  seat: number | null;
  isHost: boolean;
  /** The room this page is in; null in the main call. */
  room: BreakoutRoom | null;
  /** The room this person is given and is not in. */
  invitedTo: BreakoutRoom | null;
  /** The invitation waits for an answer. */
  asked: boolean;
  /** A move under way: the room's name, or null for the main call. */
  joining: { name: string | null } | null;
  /** The rooms closed and this page was brought back. */
  broughtBack: boolean;
  /** Rooms that ask for the host, not answered yet. */
  helpWanted: BreakoutRoom[];
  /** Someone else is in some room of the call. */
  othersPresent: boolean;
  /** The last Join did not get in. */
  failedRoom: string | null;
  join: (roomId: string) => void;
  returnToMain: () => void;
  notNow: () => void;
  gotIt: () => void;
  closeFailed: () => void;
  help: (on: boolean) => void;
  later: (room: BreakoutRoom) => void;
  /** The copy the server answered a press of the host's with. */
  put: (copy: Breakout | null) => void;
}

const seatIn = (b: Breakout, place: CallPlace) => (place.session === b.session ? place.seat : 0);

/** The host brings someone to the main call while they are not looking at the page: more people would hear and see them than they
 *  know of, so they arrive as when the rooms close, muted and with the camera off. */
const unseen = () => document.visibilityState === 'hidden';

/** What the page has to do about the latest copy. A copy of another opening of the rooms than the one this page is in may be
 *  one from before it: it is waited out unless this page has already seen its own (`outdated`). Exported for its tests. */
export function dueMove(b: Breakout | null, me: string | null, place: CallPlace, now: number, outdated = false): 'none' | 'closed' | 'moved' | 'taken_over' {
  if (!b || !me) return 'none';
  if (place.room && place.session !== b.session) return outdated ? 'closed' : 'none';
  if (!breakoutOpen(b, now)) return place.room ? 'closed' : 'none';
  const person = b.people[me];
  if (!person || person.current === place.room) return 'none';
  const mine = seatIn(b, place);
  if (person.seat > mine) return 'taken_over';
  // The same pass and another place: the host moved them. An older number is an older copy.
  return person.seat === mine && place.room !== null ? 'moved' : 'none';
}

/** The engine closed this page's room, or took the page out of it. Exported for its tests. */
export function answerRoomGone(why: 'ended' | 'removed', b: Breakout | null, me: string | null, place: CallPlace, now: number): RoomGoneAnswer {
  if (dueMove(b, me, place, now) === 'taken_over') return 'taken_over';
  if (place.room === null) return 'end';
  if (!breakoutOpen(b, now) || b.session !== place.session) return { quiet: true };
  // Deleted while it is still in the plan: the rooms closed and this page has not heard. Not in the plan: the host deleted it.
  return { quiet: unseen() || (why === 'ended' && roomOf(b, place.room) !== null) };
}

/** Renders again at the rooms' end, and when the page is shown again (a hidden page's timers wait). */
function useAtDeadline(b: Breakout | null) {
  const [, again] = useState(0);
  const end = b?.open ? deadlineOf(b) : null;
  useEffect(() => {
    if (end === null) return;
    const wake = () => again((n) => n + 1);
    const timer = setTimeout(wake, Math.max(0, end - serverNow()) + 50);
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [end]);
}

/** The invitation: hidden at the press, and back when the host gives another room. */
function useInvitation(b: Breakout | null, me: string | null, callId: string | null) {
  const person = me ? b?.people[me] : undefined;
  const asking = person?.prompt ? `${b?.session}:${person.assigned}` : null;
  const [answered, setAnswered] = useState<string | null>(null);
  if (answered !== null && answered !== asking) setAnswered(null);
  const notNow = useCallback(() => {
    setAnswered(asking);
    if (callId) void dismissBreakoutPrompt(callId);
  }, [asking, callId]);
  return { waiting: asking !== null && answered !== asking, notNow };
}

/** Rooms asking for the host, minus those the host put off. */
function useHelpWanted(b: Breakout | null, on: boolean, here: string | null) {
  const [putOff, setPutOff] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (r: BreakoutRoom) => `${r.id}:${r.helpAt}`;
  const later = useCallback((r: BreakoutRoom) => setPutOff((s) => new Set(s).add(keyOf(r))), []);
  const wanted = useMemo(() => (on && b ? b.rooms.filter((r) => r.helpBy && r.id !== here && !putOff.has(keyOf(r))) : []), [on, b, here, putOff]);
  return { wanted, later };
}

const nameOfMove = (moving: UseCall['moving'], b: Breakout | null) => (moving ? { name: moving.to ? (roomOf(b, moving.to)?.name ?? null) : null } : null);

type MovingCall = Pick<UseCall, 'status' | 'place' | 'moving' | 'moveTo' | 'takenOver'>;

/** The moves of this page: those the copy or the clock asks for, and the person's own. */
function useMoves({ status, place, moving, moveTo, takenOver }: MovingCall, copy: Breakout | null, me: string | null, callId: string | null, now: number) {
  const [broughtBack, setBroughtBack] = useState(false);
  const [failedRoom, setFailedRoom] = useState<string | null>(null);
  const settled = status === 'in-call' && !moving;
  const seen = useRef<string | null>(null);
  if (copy && copy.session === place.session) seen.current = copy.session;
  const due = settled ? dueMove(copy, me, place, now, seen.current === place.session) : 'none';
  useEffect(() => {
    if (due === 'taken_over') void takenOver();
    else if (due === 'moved') void moveTo(null, { quiet: unseen() });
    else if (due === 'closed') void moveTo(null, { quiet: true });
  }, [due, moveTo, takenOver]);

  // Brought back quietly, by this hook or by the engine's word: said once the main call is reached.
  const quiet = useRef(false);
  if (moving) quiet.current = moving.quiet;
  useEffect(() => {
    if (moving || !quiet.current) return;
    quiet.current = false;
    if (status === 'in-call') setBroughtBack(true);
  }, [moving, status]);
  useEffect(() => {
    if (callId) return;
    setBroughtBack(false);
    setFailedRoom(null);
  }, [callId]);

  const latest = useRef(copy);
  latest.current = copy;
  const join = useCallback((roomId: string) => {
    setBroughtBack(false);
    setFailedRoom(null);
    const name = roomOf(latest.current, roomId)?.name ?? null;
    void moveTo(roomId).then((at) => { if (at && at.room !== roomId) setFailedRoom(name); });
  }, [moveTo]);
  const returnToMain = useCallback(() => void moveTo(null), [moveTo]);
  const gotIt = useCallback(() => { setBroughtBack(false); setFailedRoom(null); }, []);
  const closeFailed = useCallback(() => setFailedRoom(null), []);
  return { settled, broughtBack, failedRoom, join, returnToMain, gotIt, closeFailed };
}

/** Exported for its tests. */
export function placesOf(copy: Breakout | null, open: boolean, me: string | null, place: CallPlace) {
  if (!open || !copy || !me) return { invitedTo: null, othersPresent: false };
  const person = copy.people[me];
  // A copy older than this page's own last pass still names the room the person has just left: it invites nobody.
  const given = person && person.seat >= seatIn(copy, place) ? roomOf(copy, person.assigned) : null;
  return { invitedTo: given && given.id !== place.room ? given : null, othersPresent: Object.entries(copy.people).some(([id, p]) => id !== me && p.present) };
}

/** Others in the call's other rooms: the person is not alone, whatever their own room shows. */
export const aloneCheckCall = (call: UseCall, b: Breakouts): UseCall => (b.othersPresent ? { ...call, status: 'idle' } : call);

export function useBreakouts(call: MovingCall, { running, putBreakout }: { running: ReadonlyMap<string, ChatCall>; putBreakout: (conversationId: string, b: Breakout | null) => void }, { me, conversationId, callId, roomGone }: {
  me: string | null;
  conversationId: string | null;
  /** The call this page is in; null out of a call. */
  callId: string | null;
  /** Filled here: what useCall asks when the engine room is gone. */
  roomGone: MutableRefObject<(why: 'ended' | 'removed', place: CallPlace) => RoomGoneAnswer>;
}): Breakouts {
  const { place, moving } = call;
  const run = conversationId ? running.get(conversationId) : undefined;
  const put = useCallback((b: Breakout | null) => { if (conversationId) putBreakout(conversationId, b); }, [conversationId, putBreakout]);
  const copy = (callId && run?.id === callId && run.breakout) || null;
  useAtDeadline(copy);
  const now = serverNow();
  const open = breakoutOpen(copy, now);
  const latest = useRef(copy);
  latest.current = copy;
  roomGone.current = (why, at) => answerRoomGone(why, latest.current, me, at, serverNow());

  const { settled, broughtBack, failedRoom, ...moves } = useMoves(call, copy, me, callId, now);
  const help = useCallback((on: boolean) => { if (callId) void askBreakoutHelp(callId, on); }, [callId]);

  const seat = copy && !moving ? seatIn(copy, place) : null;
  const isHost = me !== null && copy?.host === me;
  const { invitedTo, othersPresent } = placesOf(copy, open, me, place);
  const { waiting, notNow } = useInvitation(copy, me, callId);
  const { wanted, later } = useHelpWanted(copy, open && isHost, place.room);
  const { join, returnToMain, gotIt, closeFailed } = moves;
  // Not over "Could not join": the dialog would hide that card. It asks again after Got it, and the banner's Join stays.
  const asked = settled && invitedTo !== null && waiting && failedRoom === null;
  // One object until something in it changes: it is part of the call's context, which the whole app reads.
  return useMemo(() => ({
    copy, open, seat, isHost, room: roomOf(copy, place.room), invitedTo, asked, joining: nameOfMove(moving, copy), broughtBack, helpWanted: wanted, failedRoom: broughtBack ? null : failedRoom, othersPresent,
    join, returnToMain, notNow, gotIt, closeFailed, help, later, put,
  }), [copy, open, seat, isHost, place.room, invitedTo, asked, moving, broughtBack, wanted, failedRoom, othersPresent, join, returnToMain, notNow, gotIt, closeFailed, help, later, put]);
}

/** The red button also tells the server while rooms are open: a host who leaves closes them (decision 7). */
export function useTellLeft<A extends unknown[]>(leave: (...args: A) => Promise<void>, callId: MutableRefObject<string | null>, { open, seat }: Pick<Breakouts, 'open' | 'seat'>) {
  return useCallback((...args: A) => {
    if (callId.current && open && !unseen()) void tellServerLeft(callId.current, seat); // a hidden page sends nothing: the sweep sees it left
    return leave(...args);
  }, [leave, callId, open, seat]);
}
