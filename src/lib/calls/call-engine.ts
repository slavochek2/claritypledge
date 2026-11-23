/**
 * @file call-engine.ts
 * @description P1688: the engine-facing constants, options and types of one call, and the tile reader.
 * The state machine itself lives in use-call.ts; every name here is re-exported from there.
 */
import {
  ConnectionError,
  ConnectionErrorReason,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type ReconnectContext,
  type ReconnectPolicy,
  type Room,
  type RoomConnectOptions,
  type RoomOptions,
  type VideoTrack,
} from 'livekit-client';
import type { CallPassResult } from './call-pass';

/** Leave after this long in a call (spec part 6). */
export const CALL_MAX_MS = 30 * 60 * 1000;
/** Leave after this long with the page hidden (spec part 6). */
export const HIDDEN_MAX_MS = 2 * 60 * 1000;
/** A teardown step that has not answered by now is given up on; the tracks are already stopped. */
export const RELEASE_TIMEOUT_MS = 3000;

/**
 * How many times one camera turn-on asks the server to take the camera. The engine waits a fixed 10 s for the
 * server's answer and then drops that copy of the track; on a congested mobile uplink the answer was measured
 * arriving after 16 s (P1688 two-network runs). A second request with a fresh copy gets through. Bounded, because
 * camera taps are ignored while a request is waiting.
 */
export const CAMERA_PUBLISH_ATTEMPTS = 2;

/**
 * A "no answer from the server in time" error from the engine. The engine raises this reason for its signalling
 * timeouts too, so it is only read as the track-request timeout where it comes out of `publishTrack`.
 */
export function isPublishTimeout(e: unknown): boolean {
  return e instanceof ConnectionError && e.reason === ConnectionErrorReason.Timeout;
}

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

/**
 * Engine options. `stopLocalTrackOnUnpublish: false` because the default (true) would stop a track on
 * unpublish; this call stops only its own tracks, by hand. No audioCaptureDefaults / publishDefaults:
 * nothing here changes audio processing.
 */
export const CALL_ROOM_OPTIONS: RoomOptions = {
  adaptiveStream: true,
  dynacast: true,
  stopLocalTrackOnUnpublish: false,
  reconnectPolicy: callReconnectPolicy,
};

/** Connect options; `forceRelay` makes the engine use only its relay path (a restrictive network's route). */
export function callConnectOptions(forceRelay: boolean): RoomConnectOptions {
  return forceRelay ? { rtcConfig: { iceTransportPolicy: 'relay' } } : {};
}

export type CallFailure =
  | 'signed_out'
  | 'refused'
  | 'unavailable'
  | 'failed'
  | 'mic_refused'
  | 'connection_lost'
  | 'time_limit'
  | 'hidden_limit';

export type CallStatus = 'idle' | 'joining' | 'in-call' | 'reconnecting' | 'leaving' | 'failed';

export interface CallTile {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
  /** The person's microphone is muted (the engine's published mute state). */
  micMuted: boolean;
  /** Present only while that person's camera is publishing. Call `attach(el)` / `detach(el)` on it. */
  video: VideoTrack | null;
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
  requestPass: (conversationId: string, signal: AbortSignal) => Promise<CallPassResult>;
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
  hiddenMaxMs?: number;
  forceRelay?: boolean;
}

export const ROOM_EVENTS = [
  RoomEvent.ParticipantConnected,
  RoomEvent.ParticipantDisconnected,
  RoomEvent.TrackPublished,
  RoomEvent.TrackUnpublished,
  RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed,
  RoomEvent.TrackMuted,
  RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished,
  RoomEvent.LocalTrackUnpublished,
  RoomEvent.ActiveSpeakersChanged,
] as const;

/** `localMuted` is the person's own choice (the hook's state), so their own tile can never disagree with it. */
export function tilesOf(room: CallRoom, localMuted: boolean): CallTile[] {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.map((p) => {
    const isLocal = p === room.localParticipant;
    const cam = p.getTrackPublication(Track.Source.Camera);
    const mic = p.getTrackPublication(Track.Source.Microphone);
    const video = cam && !cam.isMuted && cam.track ? (cam.track as VideoTrack) : null;
    return {
      identity: p.identity, name: p.name || p.identity, isLocal,
      isSpeaking: p.isSpeaking, micMuted: isLocal ? localMuted : !!mic && mic.isMuted, video,
    };
  });
}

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
  tiles: CallTile[];
  join: (conversationId: string) => Promise<void>;
  leave: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  /** After "microphone lost": opens the microphone again. Runs only when called, never by itself. */
  reacquireMic: () => Promise<void>;
  startAudio: () => Promise<void>;
}
