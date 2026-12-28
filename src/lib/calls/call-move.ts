/**
 * @file call-move.ts
 * @description P1908 decision 8: a move between the main call and a breakout room. Not a leave: the old engine room is let go,
 * the microphone and the camera stay open, and the same tracks are sent into the next room. Loads with the engine
 * (call-runtime.ts).
 *
 * The old room goes first and the pass is asked for after, so what was said before the move belongs to the old room. A room
 * that cannot be joined is tried once more, then the main call is; a main call that cannot be joined ends the call here. A
 * room the server refuses while the rooms are open brings the person back to the room they came from.
 * A move also runs on a page that is not on screen (metered-services rule 3, seventh exception): waiting would leave the person
 * in no room, and the call could end without them. At most ROOM_TRIES + MAIN_TRIES requests per move.
 */
import { RELEASE_TIMEOUT_MS, type CallFailure, type CallPlace, type CallRoom } from './call-engine';
import type { CallPass, CallPassResult } from './call-pass';
import type { Session } from './call-config';
import { attempt, boundedBy, letGoOfRoom, publishCamera, releaseCamera } from './call-session';
import { stopShare } from './call-share';

const ROOM_TRIES = 2;
const MAIN_TRIES = 4;
const RETRY_MS = 700;
const RETRY_MAX_MS = 4_000;
const BUSY_LOOK_MS = 50;

export interface MoveSteps {
  s: Session;
  /** A breakout room's id, or null for the main call. */
  to: string | null;
  /** The rooms closed under the person: they arrive muted and with the camera off. */
  quiet: boolean;
  live: () => boolean;
  /** Asked when a room could not be entered, by someone who was in another one: did the rooms close? `refused`: the server said so. */
  roomsClosed: (to: string, refused: boolean) => boolean;
  /** The rooms closed during the move: it goes on as a quiet one. */
  onQuiet: () => void;
  /** One request each: the tries here are the retries. `room`: a breakout room's id, or the call's own id for its main room, which never starts another call.
   *  `missed`: the main room after a room that could not be entered, not by the person's choice. */
  requestPass: (room: string, missed: boolean) => Promise<CallPassResult>;
  /** Creates the engine room and wires its events to this session. */
  openRoom: () => CallRoom;
  connect: (room: CallRoom, pass: CallPass) => Promise<void>;
  sendMic: (room: CallRoom) => Promise<boolean>;
  /** Mutes as the person's own press would. `byHost`: and says that the host did it. */
  mute: (byHost: boolean) => void;
  /** The camera went off; `failed`: it could not be sent into the next room. */
  onCameraOff: (failed: boolean) => void;
}

export type MoveEnd =
  /** `refused`: not where they wanted, because the server said that room is not for them. */
  | { kind: 'arrived'; place: CallPlace; room: CallRoom; refused?: boolean }
  /** The call moved on (left, signed out) while this ran. */
  | { kind: 'stale' }
  | { kind: 'ended'; reason: CallFailure };

export const placeOf = (pass: CallPass): CallPlace => ({ room: pass.breakout?.room ?? null, session: pass.breakout?.session ?? null, seat: pass.breakout?.seat ?? 0 });

/** Lets go of the engine room in use; the tracks keep running. */
async function dropRoom(s: Session): Promise<void> {
  const room = s.room;
  letGoOfRoom(s);
  s.shareSeen.clear();
  s.room = null;
  if (room) await boundedBy(attempt(() => room.disconnect(false)), RELEASE_TIMEOUT_MS);
}

/** The wait after `failed` failed tries: doubling, with jitter, so a call's people do not all ask again at once. */
export const retryAfterMs = (failed: number, random: () => number = Math.random) => Math.round(Math.min(RETRY_MS * 2 ** (failed - 1), RETRY_MAX_MS) * (0.75 + random() * 0.5));

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A device change under way belongs to the old room; it gets a moment to finish there. */
async function devicesSettled(s: Session, live: () => boolean): Promise<void> {
  const until = Date.now() + RELEASE_TIMEOUT_MS;
  while (live() && (s.cameraBusy || s.micBusy || s.shareBusy) && Date.now() < until) await pause(BUSY_LOOK_MS);
}

/** The camera copy this call sends: the opening itself is only the source a recording copies. */
const sentCamera = (s: Session) => [...s.videoTracks].reverse().find((t) => t !== s.cameraSource && t.readyState === 'live') ?? null;

async function sendCamera(m: MoveSteps, room: CallRoom): Promise<void> {
  const { s, live } = m;
  const camera = sentCamera(s);
  if (!camera) return;
  const sent = await publishCamera(s, room, camera, live);
  if (!live()) return;
  const turnedOff = !s.videoTracks.includes(camera); // pressed while it was being sent
  if (sent && !turnedOff) return;
  await releaseCamera(s, room);
  if (live() && !turnedOff) m.onCameraOff(true);
}

type Refused = Extract<CallPassResult, { ok: false }>['reason'];
/** Refusals that pass: the person is in the call, so its main room is asked for again. */
const PASSING: readonly Refused[] = ['unavailable', 'failed', 'sweep_down', 'busy', 'too_many'];

/** What came of asking for one place. `not_now`: the server gives nobody a pass for a room this moment (too many moves, a late sweep, a full call); it does for
 *  the main room. `closed`: the rooms are. `refused`: this room is not for this person. */
type NotIn = 'failed' | 'not_now' | 'closed' | 'refused';

/** A pass that was not given: worth another try, no use for this room, or the end of the call here. */
function refusal(reason: Refused, to: string | null): MoveEnd | NotIn {
  if (reason === 'room_not_yours') return 'refused';
  if (reason === 'unavailable' || reason === 'failed' || (to === null && PASSING.includes(reason))) return 'failed';
  const over = reason === 'call_over' || reason === 'removed' || reason === 'signed_out';
  if (to !== null && (reason === 'call_full' || PASSING.includes(reason))) return 'not_now';
  if (to !== null && !over) return 'closed';
  return { kind: 'ended', reason: reason === 'call_over' ? 'ended' : reason };
}

/** Connects to one place and sends what was being sent. */
async function enter(m: MoveSteps, to: string | null, callId: string): Promise<MoveEnd | NotIn> {
  const { s, live } = m;
  const asked = await m.requestPass(to ?? callId, to === null && m.to !== null);
  if (!live()) return { kind: 'stale' };
  if (!asked.ok) return refusal(asked.reason, to);
  if (asked.pass.breakout?.muted) m.mute(true); // the host muted them while they were in no room
  try {
    const room = m.openRoom();
    await m.connect(room, asked.pass);
    if (!live()) return { kind: 'stale' };
    if (s.clone && !(await m.sendMic(room))) return { kind: 'stale' };
    await sendCamera(m, room);
    if (live() && s.room !== room) return 'failed'; // it closed while this page was entering it
    return live() ? { kind: 'arrived', place: placeOf(asked.pass), room } : { kind: 'stale' };
  } catch {
    return live() ? 'failed' : { kind: 'stale' };
  }
}

/** The rooms closed: muted, and the camera off and stopped. */
async function goQuiet(m: MoveSteps): Promise<void> {
  m.mute(false);
  m.onCameraOff(false);
  await releaseCamera(m.s, m.s.room);
}

/** Ends what does not come along: a screen share always, the camera when the rooms closed. */
async function endWhatStays(m: MoveSteps): Promise<void> {
  const { s } = m;
  await Promise.all([s.room && stopShare(s, s.room), m.quiet && goQuiet(m)]);
}

/** On the way back from a room that could not be entered: rooms that closed meanwhile make it a quiet return. */
async function quietIfClosed(m: MoveSteps, to: string, refused: boolean): Promise<void> {
  if (m.s.place.room === null || !m.roomsClosed(to, refused)) return;
  m.onQuiet();
  await goQuiet(m);
}

/** The whole move. Never throws. A connection that opened after the call moved on is closed here. */
export async function moveSteps(m: MoveSteps, callId: string): Promise<MoveEnd> {
  const { s, live } = m;
  await devicesSettled(s, live);
  if (!live()) return { kind: 'stale' };
  await endWhatStays(m);
  await dropRoom(s);
  const tries: (string | null)[] = [...(m.to === null ? [] : Array<string>(ROOM_TRIES).fill(m.to)), ...Array<null>(MAIN_TRIES).fill(null)];
  let failed = 0;
  let refused = false;
  while (tries.length > 0) {
    const to = tries.shift() ?? null;
    const end = await enter(m, to, callId);
    if (typeof end === 'object' && end.kind === 'arrived') return { ...end, refused };
    await dropRoom(s);
    if (typeof end === 'object') return end;
    if (end !== 'failed') {
      while (tries[0] != null) tries.shift();
      // Back to the room they came from, once, in place of one of the tries.
      if (end === 'refused' && !refused && s.place.room) {
        tries.unshift(s.place.room);
        tries.length = Math.min(tries.length, ROOM_TRIES + MAIN_TRIES - failed - 1);
      }
      refused ||= end === 'refused';
    } else if (tries.length > 0) await pause(retryAfterMs(++failed));
    if (!live()) return { kind: 'stale' };
    if (to !== null && tries[0] === null) await quietIfClosed(m, to, end === 'closed');
  }
  return { kind: 'ended', reason: 'connection_lost' };
}
