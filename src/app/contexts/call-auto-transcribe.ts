/**
 * @file call-auto-transcribe.ts
 * @description P1711 (founder, 2026-11-27): in a call, one person starts transcribing for everyone, as in Google Meet. Nobody
 * confirms; the others' own devices join the same transcript automatically (each records its own microphone, so every line
 * keeps its speaker), and their recording bar names who started it. Anyone stopping stops it for everyone.
 *
 * Everything is decided by who is in the call (round 117, Codex 3 and Opus 3): a device joins only a recording that someone
 * in its call is making, never one a chat member outside the call started, and it stops only for someone in the call. The
 * live read names who records and who pressed Stop (profile ids, which are the call's identities). Only a press of Stop is
 * listed (review round 122): a seat that ended any other way (End call, a lost connection, a closed tab swept later, a
 * microphone that would not open) never stops the others. Rounds 118 to 121 tried to tell those apart here, from who was in
 * the call and when, and each rule opened a new way for a leave to read as a Stop; the server knows, so it says. A Stop
 * counts for anyone seen in the call while this person recorded in the room, so someone who presses Stop and then leaves,
 * or whose tile drops for a moment, still stops it. The request it sends waits while the tab is hidden (metered-services
 * rule 3).
 *
 * This person's room is their own capture's, known the moment they start recording, not from the next read (Gemini 2,
 * Opus 1 and 4): a Stop right after starting is never undone by an automatic rejoin, and a stop by someone who joined
 * before this person's first read as a recorder still counts.
 *
 * It runs once per tab, from the call itself (CallAutoTranscribe), on the call's one read (review round 115). The rooms
 * this tab joined automatically, who started each, and who had stopped in each at its last read live here at module
 * level: a join happens once per room (never again after this person stopped it), and the part mounted again still sees a
 * stop that came while it was away (review round 114, Gemini 4). A room ends once nobody records in it, so a new start is
 * a new room.
 */
import { t } from '@lingui/core/macro';
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useLanguage } from '@/i18n/use-language';
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import { START_CONNECTION_FAILED } from '@/app/components/session/capture-copy';
import { recorderInCall, recorderName } from './who-transcribes';

const joined = new Map<string, string>();      // room id → the starter's name, '' when it is not known
const asked = new Set<string>();               // rooms a join was already attempted in, or recorded in (never twice)
/** Per room this person records in during a call: who had pressed Stop at the last read, who has been seen in the call
 *  since this person began recording there (only their Stop counts: round 117, Codex 3), whether a Stop is still to be
 *  acted on (it waits while the tab is hidden), and how to cancel that wait. */
interface RoomRead { stopped: Set<string>; seen: Set<string>; pending: boolean; cancel?: () => void }
/** Counts call stints on this device, so a join still in flight when its call ended does not mark the next stint's room
 *  (round 122, GLM 4). */
let stint = 0;
const reads = new Map<string, RoomRead>();
/** Per room, the Stops a seat of this person's had already seen when it ended, kept until the call ends: a seat begun again
 *  before the next read (Transcribe pressed right after being stopped) is not stopped a second time by them (round 123,
 *  Opus 1). */
const spent = new Map<string, Set<string>>();
/** Rooms this person was moved into (a roll to Part 2) while a Stop for everyone still waited for the tab to be shown: the
 *  Stop is acted on in the new room. A wait can only still be set while the tab is hidden, so the move was not the person's
 *  own switch of room (round 124, Opus 2). */
const carried = new Set<string>();
/** Per room, during this call: who this device saw in the call while not listed as stopped there, and of them, whose Stop
 *  it then saw listed. Only such a Stop holds back an automatic join, and it keeps doing so after its owner leaves the call
 *  (round 125, Codex 1, Opus 1). A Stop already listed when this device first saw its owner in the call (pressed before
 *  the call, or before this person joined it) holds back nothing (round 125, Opus 3, Gemini 1). */
const notStopped = new Map<string, Set<string>>();
const callStops = new Map<string, Set<string>>();
/** Rooms joined automatically and not yet opened: who was listed as stopped when the join began. Those Stops are old; one
 *  read while the seat is still opening is new, and stops this person once it opens (round 127, Codex 1). */
const joinBase = new Map<string, string[]>();
/** Rooms this person moved into straight from another (a roll to Part 2), before their state here is made: the room is new,
 *  so every Stop it lists was pressed in it (round 127, Gemini 3). */
const rolledInto = new Set<string>();
/** The room an automatic join is about to start in, or is starting in (P1857 D85: no Join button meanwhile). */
let joining: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** This person pressed Join in the call: whose transcription it is, so the label never says they started it (P1857 D33). */
export function noteJoinedByHand(roomId: string, starterName: string) {
  joined.set(roomId, starterName);
  notify();
}

/** The starter's name when this tab joined `roomId`, by itself or with Join in the call ("Someone" when it is not known);
 *  null when this person started it. */
export function useAutoJoinedBy(roomId: string | null): string | null {
  useLanguage();
  const name = useSyncExternalStore(subscribe, () => (roomId ? joined.get(roomId) ?? null : null), () => null);
  return name === '' ? t`Someone` : name;
}

/** An automatic join in this room is about to run, or running. */
export function useJoiningByItself(roomId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => roomId !== null && joining === roomId, () => false);
}

function setJoining(roomId: string | null) {
  if (joining === roomId) return;
  joining = roomId;
  notify();
}

function forgetRooms() {
  joining = null;
  stint += 1;
  asked.clear();
  reads.forEach((r) => r.cancel?.());
  reads.clear();
  carried.clear();
  notStopped.clear();
  callStops.clear();
  spent.clear();   // memory only: a rejoin takes its owner off the list at the next read anyway
  joinBase.clear();
  rolledInto.clear();
}

/** The call is over on this device. Its rooms may be joined again in the next call: someone who pressed End by mistake, or
 *  whose connection dropped, rejoins the transcript when they rejoin the call (round 118, Opus 1). Called by the call
 *  itself (CallAutoTranscribe), never by a part that mounts again mid-call, so a Stop pressed in this call still holds. */
export function forgetCallStint() {
  forgetRooms();
  // The names were for this call's automatic joins; a later join by hand outside it names nobody (round 123, Gemini 1).
  if (joined.size) { joined.clear(); notify(); }
}

/** Whose call this state belongs to. A sign-out remounts the part that watches for the call's end, so that end is never
 *  seen; a change of account forgets the call instead (round 126, Opus M1). */
let owner: string | null = null;
export function claimCallState(me: string | null) {
  if (owner !== null && owner !== me) forgetCallStint();
  owner = me;
}

/** Test reset. */
export function _resetAutoTranscribeForTesting() {
  owner = null;
  joined.clear();
  forgetRooms();
  notify();
}

/** The room someone else is recording in, as the live read named it. */
export interface AutoJoinRoom {
  roomId: string;
  roomCode: string;
  /** The room's start, so the capture keeps the room's own deadline (round 117, Codex 6; P1604 rule 8). */
  createdAt: string | null;
}

/** What a failed start tells this person: a message to show, or null when it is only logged. An automatic join that failed
 *  for a reason other than the microphone is not retried and not shown, since this person pressed nothing (review round 114,
 *  GLM 7; round 118, GLM 6); a microphone that would not open is always told, and so is a recording bar that would not
 *  download (P1924, founder's wording 2026-12-25). */
export function startFailureMessage(auto: boolean, reason: string | undefined): string | null {
  if (reason === 'microphone') return t`The microphone could not be opened, so nothing is being transcribed.`;
  if (reason === 'connection') return START_CONNECTION_FAILED;
  if (reason === 'hours') return null;   // P1892: HoursRefusedNotice says it
  return auto ? null : t`Could not start transcribing. Please try again.`;
}

/** Tells this person a start failed, or logs it when only logged (`reason` undefined: the start threw). One place for both
 *  of the start's failure paths, so the call's quiet join is tested as it runs (round 120, Codex 5, GLM 2). */
export function reportStartFailure(auto: boolean, reason: string | undefined, showError: (message: string) => void): void {
  const message = startFailureMessage(auto, reason);
  if (message) showError(message);
  else console.warn('[calls] joining the call transcript did not start:', reason ?? 'the start failed');   // not retried (round 118, GLM 6)
}

/** Someone in the call: their profile id (the call's identity) and name. */
export interface CallPerson { id: string; name: string }

export interface AutoTranscribeInput {
  /** This chat's call is up on this device. */
  inCall: boolean;
  /** The chat's live transcription, as last read; undefined while unread. */
  live: ChatLiveTranscription | null | undefined;
  /** The people in the call, this person included. */
  people: CallPerson[];
  /** This device is reconnecting to the call: its tiles go for a moment and nobody has left (round 119, Opus 2). */
  reconnecting?: boolean;
  /** This person's profile id. */
  me: string | null;
  /** The room this person is recording in, in this chat; null when not recording here. */
  myRoomId: string | null;
  /** This person is recording somewhere else: a join would end that recording first (review round 116, Codex 3). */
  recordingElsewhere: boolean;
  /** The call has lost this person's microphone: a join could not record either (round 117, Opus 2). */
  micLost: boolean;
  /** This person muted the call. The transcript records its own copy of the microphone, so joining now would put speech
   *  they chose not to send into the shared transcript (round 118, Codex 3); they join once they unmute. */
  muted: boolean;
  /** A start is underway (pressed here or elsewhere). */
  starting: boolean;
  /** Starts this person's capture in exactly this room (refused once it has ended). */
  start: (room: AutoJoinRoom) => Promise<boolean>;
  /** Stops this person's capture. */
  stop: () => void;
}

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** The tab is shown. A read that resolves after the tab was hidden starts nothing until it is shown again (round 117,
 *  Codex 1: metered-services rule 3). */
function useShown(): boolean {
  return useSyncExternalStore(subscribeVisibility, () => document.visibilityState !== 'hidden', () => true);
}

/** Runs `fn` now if the tab is shown, else once it is shown again; returns a cancel. */
function whenShown(fn: () => void): () => void {
  if (document.visibilityState !== 'hidden') {
    fn();
    return () => {};
  }
  const onChange = () => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', onChange);
    fn();
  };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

/** Runs `stop` once the tab is shown (now, if it is), unless cancelled first. A wait already running is kept. */
function actOnStop(r: RoomRead, stop: () => void) {
  if (r.cancel) return;
  let done = false;
  const off = whenShown(() => {
    done = true;
    r.cancel = undefined;
    stop();
  });
  if (!done) r.cancel = () => {
    off();
    r.cancel = undefined;
  };
}

/** Who had pressed Stop in `room` before this person began recording in it: the last read that did not show them recording.
 *  `undefined` when this tab has not had such a read (they were recording before the call): the first read counts. */
function seedFor(room: string, before: ChatLiveTranscription | null | undefined, read: ChatLiveTranscription | null): string[] | null {
  if (before === undefined) return read ? read.stoppedIds : null;
  return before?.roomId === room ? before.stoppedIds : [];
}

/** Records what this read shows about who stopped in its room, among the people in the call. Idempotent, so it may run on
 *  every render (a StrictMode double render included): the join decision below must see this read's Stops. */
function noteStops(inCall: boolean, live: ChatLiveTranscription | null | undefined, people: CallPerson[]) {
  if (!inCall || !live) return;
  let seen = notStopped.get(live.roomId);
  if (!seen) notStopped.set(live.roomId, (seen = new Set()));
  let stops = callStops.get(live.roomId);
  if (!stops) callStops.set(live.roomId, (stops = new Set()));
  for (const id of live.stoppedIds) if (seen.has(id)) stops.add(id);
  for (const id of stops) if (!live.stoppedIds.includes(id)) stops.delete(id);   // recording again: a later Stop is new
  for (const p of people) if (!live.stoppedIds.includes(p.id)) seen.add(p.id);
}

/** The room to join and who started it: someone in the call records there, and this person may join now (not recording
 *  here or anywhere, not starting, the tab shown, the call's microphone working and not muted). Null when there is nothing
 *  to join. */
function joinTarget(input: AutoTranscribeInput, shown: boolean): (AutoJoinRoom & { starter: string }) | null {
  const { inCall, live, people, me, myRoomId, recordingElsewhere, micLost, muted, starting } = input;
  if (!inCall || !live || live.iAmRecording) return null;
  if (!shown || micLost || muted || myRoomId || recordingElsewhere || starting) return null;
  // Reconnecting, the people are those from before it, so who is in the call is not known (round 120, Codex 2).
  if (input.reconnecting) return null;
  const recorder = recorderInCall(live, people, me);
  if (!recorder) return null;
  // Someone pressed Stop for everyone in this call and is still listed: the others may not have stopped yet (their next read
  // is up to 15 s away), so joining now would leave this person recording alone (round 124, Codex 1). Counted even once the
  // stopper has left the call (round 125, Codex 1, Opus 1); once they record again they leave the list, and joining resumes.
  if ([...(callStops.get(live.roomId) ?? [])].some((id) => id !== me)) return null;
  const starter = recorderName(live, recorder, people);   // '': the bar says "Someone"
  return { roomId: live.roomId, roomCode: live.roomCode, createdAt: live.roomCreatedAt, starter };
}

/**
 * Joins a transcript someone else in this call started, once per room, and stops this person's own capture when someone
 * recording with them in the call stops. Only during the call: outside one, joining stays the person's choice.
 */
export function useAutoTranscribe(input: AutoTranscribeInput): void {
  const { inCall, live, people, me, myRoomId, start, stop } = input;
  const shown = useShown();
  const mineRoom = inCall && myRoomId ? myRoomId : null;
  const read = live && mineRoom && live.roomId === mineRoom ? live : null;
  const latest = useRef({ people, stop, mineRoom, me, read, live });
  useEffect(() => {
    latest.current = { people, stop, mineRoom, me, read, live };
  });
  // Everyone in the call while this person records in the room: a Stop by any of them counts, even once they have left the
  // call or while their tile is away for a moment (round 122, GLM 3).
  const presentKey = JSON.stringify(people.map((p) => p.id));
  useEffect(() => {
    const r = mineRoom ? reads.get(mineRoom) : undefined;
    if (r) (JSON.parse(presentKey) as string[]).forEach((id) => r.seen.add(id));
  }, [mineRoom, presentKey]);
  // The last read that did not show this person recording (undefined until there is one).
  const before = useRef<ChatLiveTranscription | null | undefined>(undefined);
  useEffect(() => {
    if (live !== undefined && !live?.iAmRecording) before.current = live;
    // A read while not recording here shows who is still listed as stopped; anyone it no longer lists recorded again, so a
    // later Stop of theirs is new, not one this person already acted on (round 126, Codex 3).
    if (live && !live.iAmRecording) {
      const old = spent.get(live.roomId);
      if (old) spent.set(live.roomId, new Set([...old].filter((id) => live.stoppedIds.includes(id))));
    }
  }, [live]);

  // Join: someone in the call is recording, this person is not (here or anywhere), and this tab has not tried this room.
  noteStops(inCall, live, people);
  const join = joinTarget(input, shown);
  const joinId = join?.roomId ?? null;
  const joinCode = join?.roomCode ?? null;
  const joinCreatedAt = join?.createdAt ?? null;
  const starterName = join?.starter ?? null;
  // Before this render is painted, so Join never shows for the moment until the join starts.
  useLayoutEffect(() => {
    if (joinId && !asked.has(joinId)) setJoining(joinId);
  }, [joinId]);
  useEffect(() => {
    if (!joinId || !joinCode || asked.has(joinId)) return;
    asked.add(joinId);
    const at = stint;
    const base = latest.current.live;
    joinBase.set(joinId, base && base.roomId === joinId ? base.stoppedIds : []);
    start({ roomId: joinId, roomCode: joinCode, createdAt: joinCreatedAt })
      .then((ok) => {
        // A join that finished after its call ended is not this stint's (the call's end stops it as it begins).
        if (!ok) joinBase.delete(joinId);
        if (!ok || at !== stint) return;
        joined.set(joinId, starterName ?? '');
        notify();
      })
      .catch((err) => {
        joinBase.delete(joinId);
        console.error('[calls] joining the transcript failed:', err);   // review round 114, Gemini 6
      })
      .finally(() => { if (joining === joinId) setJoining(null); });
  }, [joinId, joinCode, joinCreatedAt, starterName, start]);

  // A room this person no longer records in is forgotten here, waiting Stop included: after their own Stop, or a switch of
  // room, nothing from it is acted on (round 116, GLM 3). Not on a remount or a StrictMode replay: the room is the same.
  const lastRoom = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastRoom.current;
    lastRoom.current = mineRoom;
    if (!prev || prev === mineRoom) return;
    const gone = reads.get(prev);
    gone?.cancel?.();
    // A read of that room in this same render that does not show this person recording is at least as new as the seat's end
    // (every read during the seat showed them recording), so anyone it no longer lists recorded again (round 126, Codex 3).
    const now = latest.current.live;
    const after = now && now.roomId === prev && !now.iAmRecording ? now.stoppedIds : null;
    if (gone) spent.set(prev, after ? new Set([...gone.stopped].filter((id) => after.includes(id))) : gone.stopped);
    // Housekeeping: a carry is used up as its room's state is made (round 125, Codex 2), so none is left for a room it leaves
    // (Opus 4's case no longer arises: mutant run, no behaviour changes); dropped anyway, never carried again.
    carried.delete(prev);
    rolledInto.delete(prev);
    if (mineRoom) rolledInto.add(mineRoom);
    if (gone?.pending && mineRoom) carried.add(mineRoom);
    reads.delete(prev);
    if (joined.delete(prev)) notify();   // that seat is over, and its starter's name with it (round 123, Gemini 1)
  }, [mineRoom]);

  // Stop for everyone: someone in the call newly pressed Stop in this person's room.
  const stoppedKey = read ? JSON.stringify(read.stoppedIds) : null;
  useEffect(() => {
    if (!mineRoom) return;
    // A room this person records in is never joined automatically again, from the moment they start (Opus 1): after their
    // own Stop the others are still recording for a moment, and that read must not bring them back.
    asked.add(mineRoom);
    const present = latest.current.people.map((p) => p.id);
    let r = reads.get(mineRoom);
    if (!r) {
      // An automatic join's seat counts as Stops only those listed when the join began (round 127, Codex 1).
      const base = joinBase.get(mineRoom);
      joinBase.delete(mineRoom);
      const seed = base ?? (rolledInto.delete(mineRoom) ? [] : seedFor(mineRoom, before.current, latest.current.read));
      // Recording since before the call, and nothing read yet: wait for a read, unless a Stop was carried into this room,
      // which needs none (round 125, Codex 2: the read after a roll may be late, or name the old room).
      if (!seed && !carried.has(mineRoom)) return;
      // Seen: everyone in the call now, and everyone this device saw in the call while not stopped in this room, so a Stop
      // by someone who left before this person's seat opened still counts (round 126, Codex 2).
      const seen = new Set([...present, ...(notStopped.get(mineRoom) ?? [])]);
      r = { stopped: new Set([...(seed ?? []), ...(spent.get(mineRoom) ?? [])]), seen, pending: carried.delete(mineRoom) };
      spent.delete(mineRoom);
      reads.set(mineRoom, r);
    }
    if (stoppedKey !== null) {
      const now = JSON.parse(stoppedKey) as string[];
      const room = r;
      present.forEach((id) => room.seen.add(id));
      if (now.some((id) => !room.stopped.has(id) && id !== latest.current.me && room.seen.has(id))) room.pending = true;
      // Someone who rejoined leaves the list, so a later Stop of theirs is new again (review round 116, Gemini 5).
      room.stopped = new Set(now);
    }
    if (!r.pending) return;
    const room = mineRoom;
    const entry = r;
    actOnStop(entry, () => {
      if (latest.current.mineRoom !== room) return;
      // Kept, not deleted, so a later read cannot seed it afresh and count the same Stop twice; the room is forgotten once
      // this person's capture ends (the effect above).
      entry.pending = false;
      latest.current.stop();
    });
  }, [mineRoom, stoppedKey]);

  // The wait is cancelled when the part goes (or StrictMode replays the effect), and the Stop stays pending: the effect
  // above arms it again on the next mount (round 122, Codex 4 and GLM 7). The call's end clears it (forgetCallStint), so a
  // Stop from one stint never fires in a later one (round 117, Opus 9).
  useEffect(() => {
    if (!mineRoom) return;
    return () => reads.get(mineRoom)?.cancel?.();
  }, [mineRoom]);
}
