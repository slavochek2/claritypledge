/**
 * @file call-config.ts
 * @description P1688: the constants, options and types of one call that do not need the engine library at runtime.
 * P1749: this module takes ONLY types from 'livekit-client', so the app shell can import it (through use-call.ts)
 * without pulling the engine into the entry chunk. Anything that needs an engine VALUE (an enum, a class, a preset)
 * belongs in call-engine.ts, which loads with the engine at join time. call-engine.ts re-exports everything here.
 */
import type {
  AudioPreset,
  LocalAudioTrack,
  ReconnectContext,
  ReconnectPolicy,
  Room,
  RoomConnectOptions,
  RoomOptions,
  VideoTrack,
} from 'livekit-client';
import type { CallPassResult, PassRefusal } from './call-pass';
import type { RecordingTap } from '@/lib/recording/recording-tap';
import type { CallQuality } from '@/lib/recording/upload-pacing';

/** Leave after this long in a call (spec part 6). */
export const CALL_MAX_MS = 30 * 60 * 1000;
/** Leave after this long with the page hidden (spec part 6). */
export const HIDDEN_MAX_MS = 2 * 60 * 1000;
/**
 * P1711 D7, P1787: a room call's own browser limit, BEHIND the server's 180-minute end (call_minutes in
 * _chat_call_limits): it fires 5 minutes after the server's end, as a backstop. The server stays the authority.
 */
export const ROOM_CALL_MAX_MS = 185 * 60 * 1000;
/** P1787: how long after an event meeting's latest possible end the browser's own limit may fire. */
export const MEETING_BROWSER_LAG_MS = 5 * 60 * 1000;

/**
 * P1787: how long the browser's time limit waits from now. An event meeting's pass names its latest possible end; the
 * limit then never fires before that end plus the lag, however early the person joined (a meeting opens 45 minutes
 * before its start and may run 180 minutes past it).
 */
export function callLimitDelayMs(maxCallMs: number, meetingLatestEndMs: number | null, nowMs: number): number {
  if (meetingLatestEndMs === null) return maxCallMs;
  return Math.max(maxCallMs, meetingLatestEndMs + MEETING_BROWSER_LAG_MS - nowMs);
}

/** P1711 D5: the camera is captured at most 640x360 and sent at most 500 kbit/s, one layer. */
export const CALL_CAMERA_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640, max: 640 },
  height: { ideal: 360, max: 360 },
};
export const CALL_VIDEO_MAX_BITRATE = 500_000;
/** A teardown step that has not answered by now is given up on; the tracks are already stopped. */
export const RELEASE_TIMEOUT_MS = 3000;

/**
 * How many times one camera turn-on asks the server to take the camera. The engine waits a fixed 10 s for the
 * server's answer and then drops that copy of the track; on a congested mobile uplink the answer was measured
 * arriving after 16 s (P1688 two-network runs). A second request with a fresh copy gets through. Bounded, because
 * camera taps are ignored while a request is waiting.
 */
export const CAMERA_PUBLISH_ATTEMPTS = 2;

/** Engine reconnect is bounded: stop after this many failed attempts or this long since the drop, whichever first. */
export const RECONNECT_MAX_ATTEMPTS = 5;
export const RECONNECT_MAX_TOTAL_MS = 30_000;
const RECONNECT_BASE_DELAY_MS = 500;
const RECONNECT_MAX_DELAY_MS = 5_000;

export const callReconnectPolicy: ReconnectPolicy = {
  nextRetryDelayInMs(context: ReconnectContext): number | null {
    if (context.retryCount >= RECONNECT_MAX_ATTEMPTS || context.elapsedMs >= RECONNECT_MAX_TOTAL_MS) return null;
    return Math.min(RECONNECT_BASE_DELAY_MS * 2 ** context.retryCount, RECONNECT_MAX_DELAY_MS);
  },
};

/** The engine's `AudioPresets.speech`, written out so this module needs no engine value at runtime (P1749).
 *  src/tests/p1688-use-call.test.ts pins CALL_ROOM_OPTIONS.publishDefaults to the engine's own preset. */
const SPEECH_AUDIO_PRESET: AudioPreset = { maxBitrate: 24_000 };

/**
 * Engine options. `stopLocalTrackOnUnpublish: false` because the default (true) would stop a track on
 * unpublish; this call stops only its own tracks, by hand. No audioCaptureDefaults: nothing here changes
 * audio processing (echo cancelling stays at the browser default). publishDefaults set only how sound and
 * video are ENCODED (P1711 D5): speech quality with redundancy kept, video at most 500 kbit/s, no simulcast.
 */
export const CALL_ROOM_OPTIONS: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  stopLocalTrackOnUnpublish: false,
  reconnectPolicy: callReconnectPolicy,
  publishDefaults: {
    audioPreset: SPEECH_AUDIO_PRESET,
    red: true,
    simulcast: false,
    videoEncoding: { maxBitrate: CALL_VIDEO_MAX_BITRATE, maxFramerate: 30 },
  },
};

/** Connect options; `forceRelay` makes the engine use only its relay path (a restrictive network's route). */
export function callConnectOptions(forceRelay: boolean): RoomConnectOptions {
  return forceRelay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : {};
}

/** How a join starts. `callId` (P1711 review round 1, Codex 8): the direct call this join is for; a pass for any other
 *  call in the chat (the expected one ended and a new one began while the pass was on its way) is not used. */
export interface JoinOptions {
  muted?: boolean;
  callId?: string;
  /** P1825: turn the camera on once this join reaches 'in-call' (a guest's choice made while waiting). */
  camera?: boolean;
  /** P1857 D84: someone who asked to join a meeting: without a microphone they join muted, and none is opened (so the browser
   *  asks nothing) while they join muted and have not allowed it. */
  micOptional?: boolean;
  /** P1857 D84: this join starts by itself, with no press (a meeting link opened by someone already let in): a browser that
   *  has not been asked about the microphone is not asked now, so they join muted and Unmute asks. With `micOptional`. */
  unpressed?: boolean;
  /** P1847: a Rejoin of a direct call, which waits for the page to be shown like any other join. */
  rejoin?: boolean;
  /** P1908: the breakout room this person was in (a refresh, a lost connection). Closed meanwhile: the main room of the same
   *  call, `roomOf`, so this never starts another call. */
  room?: string;
  roomOf?: string;
}

/** P1847: only a one-on-one call just placed or accepted is joined while the page is hidden (`callId` names such a call). */
export const joinsWhileHidden = (opts?: JoinOptions) => !!opts?.callId && !opts.rejoin;
export const pageHiddenFor = (opts?: JoinOptions) => !joinsWhileHidden(opts) && document.visibilityState === 'hidden';

/** The mic and camera choices the last start() in a chat joined with (P1825). */
export interface LastJoinChoice {
  id: string;
  muted?: boolean;
  camera?: boolean;
  micOptional?: boolean;
}

/** P1825 (/finish round 4, Codex): a join that failed is retried with the same mic and camera choices. Join call passes no
 *  options, so a guest who chose mic off in the lobby would otherwise join with the mic open on the retry. Only right after
 *  a failure in the same chat; any other start uses what it was given. Records what this start joins with. */
export function withLastChoice(
  last: { current: LastJoinChoice | null },
  id: string,
  opts: JoinOptions | undefined,
  status: CallStatus,
): JoinOptions | undefined {
  const prev = last.current;
  const use = !opts && status === 'failed' && prev?.id === id ? { muted: prev.muted, camera: prev.camera, micOptional: prev.micOptional } : opts;
  last.current = { id, muted: use?.muted, camera: use?.camera, micOptional: use?.micOptional };
  return use;
}

export type CallFailure =
  | 'signed_out'
  | PassRefusal
  | 'unavailable'
  | 'failed'
  | 'mic_refused'
  | 'connection_lost'
  | 'time_limit'
  | 'hidden_limit'
  /** P1711 D8: the engine dropped this connection because the same person joined from another device or tab. */
  | 'taken_over'
  /** P1711 D8: the server removed this person from the call (access, a block, signed out, the switch). */
  | 'removed'
  /** P1892: that removal, because this person's 5 minutes in a Free host's call were over. Complete in itself: the call row is
   *  not read after it, as the call goes on without them and its own end, later, is not why they left. */
  | 'own_time_over'
  /** P1711 D8: the server ended the call; the call row says why. */
  | 'ended';

/** P1711 D8: every end except a lost connection is final on that device: it never rejoins by itself. */
export function isFinalEnd(f: CallFailure | null): boolean {
  return f !== null && f !== 'connection_lost';
}

export type CallStatus = 'idle' | 'joining' | 'in-call' | 'reconnecting' | 'leaving' | 'failed';

/** P1793: someone else went from the call. `dropped`: the engine did not report that they left on purpose. */
export interface RemoteGone {
  identity: string;
  dropped: boolean;
  /** P1920: when this tab saw them go (Date.now()), so a left line can wait for the call's end to arrive. */
  at: number;
}

export interface CallTile {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
  /** The person's microphone is muted (the engine's published mute state). */
  micMuted: boolean;
  /** P1862: the engine's rating of this person's connection. */
  quality?: CallQuality;
  /** Present only while that person's camera is publishing. Call `attach(el)` / `detach(el)` on it. */
  video: VideoTrack | null;
}

/** P1780: the screen share on show: the newest one in the call (D2). */
export interface CallShare {
  identity: string;
  name: string;
  isLocal: boolean;
  /** null while this page does not receive it (hidden tab, off screen: the engine's adaptive stream). */
  video: VideoTrack | null;
}

/**
 * P1780: this browser can share a screen: it has the browser's chooser and is not a touch-only device (phones and tablets
 * watch only). A wide phone held sideways is still touch-only.
 */
export function canShareScreen(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  if (typeof navigator.mediaDevices?.getDisplayMedia !== 'function') return false;
  const touchOnly = typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches;
  return !touchOnly;
}

/** The slice of the engine's Room this hook uses; a test stands in for it. */
export type CallRoom = Pick<Room, 'connect' | 'disconnect' | 'on' | 'off' | 'localParticipant' | 'remoteParticipants' | 'startAudio' | 'canPlaybackAudio'>;

/** A remote audio track as this hook uses it. */
export interface RemoteAudio {
  kind: string;
  attach: () => HTMLMediaElement;
  detach: (el?: HTMLMediaElement) => unknown;
}

export interface UseCallDeps {
  /** `missed` (P1908): back to the main room from a room that could not be entered, so the person's place there is kept. */
  requestPass: (conversationId: string, signal: AbortSignal, evenHidden?: boolean, room?: string, once?: boolean, missed?: boolean) => Promise<CallPassResult>;
  acquireMic: () => Promise<MediaStream>;
  openCamera: () => Promise<MediaStream>;
  createRoom: (options: RoomOptions) => CallRoom;
  /** Wraps a microphone copy as the engine's own user-provided audio track (never stopped or re-acquired by the engine). */
  wrapMicTrack: (track: MediaStreamTrack) => LocalAudioTrack;
}

export interface UseCallOptions extends Partial<UseCallDeps> {
  /** Signing out leaves the call. */
  signedIn: boolean;
  maxCallMs?: number;
  /** null: the call stays connected while the page is hidden (P1711 D7, room calls only). */
  hiddenMaxMs?: number | null;
  forceRelay?: boolean;
  /** P1799: told of every change to this call's microphone, mute and camera, in the same step as the call makes it. */
  recordingTap?: RecordingTap | null;
  /** P1908: asked when this page's breakout room is gone, or it was removed from one. Absent: the call ends here. */
  onRoomGone?: (why: 'ended' | 'removed', place: CallPlace) => RoomGoneAnswer;
  /** P1964: told once per join, as it reaches 'in-call'. A move between rooms and a reconnect are not joins. */
  onInCall?: (conversationId: string) => void;
}

/** P1799: what the video upload queue reads to decide whether it may send during the call. */
export interface CallUplink {
  quality: CallQuality;
  /** P1799 §2: the call's own sent video is held back by this laptop's CPU (`qualityLimitationReason` 'cpu'). */
  cpuLimited: boolean;
}

/** P1892 D5: the most people in one call; the database enforces it. */
export const CALL_PEOPLE_MAX = 14;

export interface HostHoursLeft { callId: string; minutes: number }

export interface UseCall {
  status: CallStatus;
  failure: CallFailure | null;
  muted: boolean;
  cameraOn: boolean;
  /** A camera turn-on or turn-off is in progress; further taps are ignored. */
  cameraPending: boolean;
  cameraError: boolean;
  /** With `cameraError`: the camera opened, but it could not be sent into the call (a slow connection, or the server refused it). */
  cameraSendFailed: boolean;
  micLost: boolean;
  /** The browser refused to play remote audio; show a control that calls `startAudio`. */
  audioBlocked: boolean;
  /** P1777: the last device chosen by hand could not be used; the old one stayed. Cleared by the next switch. `mic-off`
   *  (P1857 D84): the call was joined without a microphone, and the press that turns it on was refused. */
  deviceError: 'mic' | 'cam' | 'speaker' | 'mic-off' | null;
  tiles: CallTile[];
  /** P1780: the share on show (newest), or null. */
  share: CallShare | null;
  /** P1780: this page is sharing its screen. */
  sharing: boolean;
  /** P1780: a start or stop is in progress; further presses are ignored. */
  sharePending: boolean;
  /** P1780: the last start was refused (the call is too large to share, or the browser refused the capture). */
  shareRefused: boolean;
  /** P1780: this browser can share, and the call's pass allows it. */
  canShare: boolean;
  /** P1780: starts (browser chooser) or stops this page's share. */
  toggleShare: () => Promise<void>;
  /** P1787: the call joined is an online event meeting (its pass said so): the alone check applies. Set by every join
   *  just before 'in-call' and not cleared at the end: read it only together with status 'in-call'. */
  eventMeeting: boolean;
  /** P1892: this call's pass said the host (this person) has less of the month left than the call can last. */
  hostHoursLeft: HostHoursLeft | null;
  /** P1793: the last other person who went from this call, and whether they left (pressed Leave, closed the page) or
   *  dropped (their connection was lost). Null while nobody has gone, and again once someone joins. */
  remoteGone: RemoteGone | null;
  /** P1865: the host muted this person's microphone (shown with "muted" until they unmute themselves). */
  hostMuted: boolean;
  /** `muted`: the microphone goes out muted from its first publish (P1711 review: a mute chosen while ringing). */
  join: (conversationId: string, opts?: JoinOptions) => Promise<void>;
  leave: () => Promise<void>;
  /** The server ended the call (its hour or the month's minutes ran out): leaves and reports why. */
  endedByServer: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  /** After "microphone lost": opens the microphone again. Runs only when called, never by itself. */
  reacquireMic: () => Promise<void>;
  startAudio: () => Promise<void>;
  /** P1777 D1: switches to exactly this camera while it is on; while it is off, only remembers it (it stays off). */
  /** P1777: a microphone chosen by hand in a call; a failure (the device would not open) shows the call's notice. */
  switchMic: (deviceId: string) => Promise<boolean>;
  switchCamera: (deviceId: string) => Promise<boolean>;
  /** P1777 D1: sends the call's sound to this speaker. */
  setSpeaker: (deviceId: string) => Promise<boolean>;
  /** P1777: the device this call reads from now, when the browser says (for the menu's check mark). */
  deviceInUse: (kind: 'mic' | 'cam') => string | null;
  /** P1799: the joined call's room (null when not joined), for the recording nudge (call-signal.ts) and the uplink the
   *  uploads are paced by (call-uplink.ts readUplink). */
  room: () => CallRoom | null;
  /** P1908: where this page is connected, and the move under way (`to` null: to the main room). */
  place: CallPlace;
  moving: { to: string | null; quiet: boolean } | null;
  /** P1908: goes to a breakout room or back to the main room, keeping the microphone and camera open. `quiet`: arrives muted,
   *  camera off (the rooms closed). Resolves with the place reached, or null when the call ended or a move is under way. */
  moveTo: (room: string | null, opts?: { quiet?: boolean }) => Promise<MovedPlace | null>;
  /** P1908: another device of this person took over in another room of the call: it ends here, as `taken_over`. */
  takenOver: () => Promise<void>;
}

/** P1908: which place of the call this page is connected to. `room`: a breakout room, or null for the main room. `session`
 *  and `seat`: the pass that let it in (CallPass.breakout); null when no rooms were open then. */
export interface CallPlace { room: string | null; session: string | null; seat: number }
/** Where a move ended. `refused`: not where the person wanted, because the server said that room is not for them. */
export type MovedPlace = CallPlace & { refused?: boolean };
export const MAIN_PLACE: CallPlace = { room: null, session: null, seat: 0 };

/** P1908: the engine room this page was in is gone, or it was taken out of it. What the page does then. */
export type RoomGoneAnswer = 'end' | 'taken_over' | { quiet: boolean };

/** Everything one attempt has opened, so one function can release it all, safely more than once. */
export interface Session {
  room: CallRoom | null;
  micStream: MediaStream | null;
  clone: MediaStreamTrack | null;
  videoTracks: MediaStreamTrack[];
  timers: ReturnType<typeof setTimeout>[];
  detach: (() => void)[];
  /** P1908: the listeners on the engine room in use; a move between rooms lets go of these and keeps `detach`. */
  roomDetach: (() => void)[];
  /** P1908: the chat and the call of this attempt's pass, for the pass of a move. */
  conversationId: string | null;
  callId: string | null;
  place: CallPlace;
  moving: boolean;
  audio: Map<RemoteAudio, HTMLMediaElement>;
  /** Cancels this attempt's pass request and its retries. */
  abort: AbortController;
  /** The one teardown of this attempt. */
  release: Promise<void> | null;
  /** The one end of this attempt, state writes included. */
  ending: Promise<void> | null;
  /** Where the end lands. A person's Leave wins over any other reason that arrives during the release. */
  target: 'idle' | CallFailure;
  cameraBusy: boolean;
  micBusy: boolean;
  /** What the person last chose for their microphone; applied to any replacement clone. */
  muted: boolean;
  /**
   * A replacement microphone acquired by "ask again" and not yet promoted: teardown releases it. `engineTrack` is the
   * engine's own wrapper around the clone (P1711 D6), set before the publish starts, so a Mute pressed while the
   * publish is pending reaches the track the engine holds.
   */
  spare: { stream: MediaStream; clone: MediaStreamTrack; engineTrack?: LocalAudioTrack } | null;
  /** P1780: this page's published screen-share capture, stopped by the teardown (leaving never leaves it running). */
  shareTracks: MediaStreamTrack[];
  shareStartedAt: number | null;
  /** P1780: when this page first saw each share (track id), for D2's newest. */
  shareSeen: Map<string, number>;
  shareBusy: boolean;
  /** P1780: the pass allowed sharing. */
  shareAllowed: boolean;
  /** P1787: the pass's event-meeting latest end (ms), or null for any other call. */
  meetingLatestEndMs: number | null;
  /** P1892: the pass's end of this person's own time in a Free host's call (ms); null when none applies. */
  ownTimeEndsMs: number | null;
  /**
   * P1799: the camera's one opening. The call publishes a copy of it held at the call's size; a recording raises the
   * source and takes its own copy. Both the source and the call's copy are in `videoTracks`, so every release stops both.
   */
  cameraSource: MediaStreamTrack | null;
  /** P1799: the last change of the sent camera (a switch or a resize); the next one waits for it. */
  cameraChange: Promise<unknown>;
  /** P1799: the call could not go on sending the camera after a resize; the screen says the camera is off. `unopened`
   *  (P1857 R4): no camera would open, so the note is about the camera and not about sending. */
  cameraLost: ((unopened?: boolean) => void) | null;
  /** P1799: the recording this attempt reports its tracks to, or null. */
  tap: RecordingTap | null;
}

export function emptySession(): Session {
  return {
    room: null, micStream: null, clone: null, videoTracks: [], timers: [], detach: [], roomDetach: [], audio: new Map(),
    conversationId: null, callId: null, place: MAIN_PLACE, moving: false,
    abort: new AbortController(), release: null, ending: null, target: 'idle', cameraBusy: false, micBusy: false, muted: false, spare: null,
    shareTracks: [], shareStartedAt: null, shareSeen: new Map(), shareBusy: false, shareAllowed: false,
    meetingLatestEndMs: null, ownTimeEndsMs: null,
    cameraSource: null, cameraChange: Promise.resolve(), cameraLost: null, tap: null,
  };
}

/** The test seams a caller passed, without the ones left undefined (so the defaults stay). */
export function stripUndefined(o: UseCallOptions): Partial<UseCallDeps> {
  const out: Partial<UseCallDeps> = {};
  if (o.requestPass) out.requestPass = o.requestPass;
  if (o.acquireMic) out.acquireMic = o.acquireMic;
  if (o.openCamera) out.openCamera = o.openCamera;
  if (o.createRoom) out.createRoom = o.createRoom;
  if (o.wrapMicTrack) out.wrapMicTrack = o.wrapMicTrack;
  return out;
}
