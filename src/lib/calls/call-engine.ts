/**
 * @file call-engine.ts
 * @description P1688: the engine-facing constants, options and types of one call, and the tile reader.
 * The state machine itself lives in use-call.ts.
 *
 * P1749: this module needs engine VALUES at runtime, so it loads with the engine (call-runtime.ts) at join time and is
 * never reached by the app shell. Everything that needs only engine types lives in call-config.ts and is re-exported
 * here unchanged, so existing imports from this path keep working.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { ConnectionError, ConnectionErrorReason, RoomEvent, Track, type VideoTrack } from 'livekit-client';
import type { CallRoom, CallTile } from './call-config';
import { ratingOf } from './connection-rating';

export * from './call-config';

/**
 * A "no answer from the server in time" error from the engine. The engine raises this reason for its signalling
 * timeouts too, so it is only read as the track-request timeout where it comes out of `publishTrack`.
 */
export function isPublishTimeout(e: unknown): boolean {
  return e instanceof ConnectionError && e.reason === ConnectionErrorReason.Timeout;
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
  RoomEvent.ConnectionQualityChanged,
] as const;

let UNNAMED_CALLER = follow(() => t`Someone`, (words) => { UNNAMED_CALLER = words; }); // [copy]

/** `localMuted` is the person's own choice (the hook's state), so their own tile can never disagree with it. */
export function tilesOf(room: CallRoom, localMuted: boolean): CallTile[] {
  const people = [room.localParticipant, ...room.remoteParticipants.values()];
  return people.map((p) => {
    const isLocal = p === room.localParticipant;
    const cam = p.getTrackPublication(Track.Source.Camera);
    const mic = p.getTrackPublication(Track.Source.Microphone);
    const video = cam && !cam.isMuted && cam.track ? (cam.track as VideoTrack) : null;
    return {
      // A person with no display name shows as "Someone", never as their account identifier (review round 9, Codex 3).
      identity: p.identity, name: p.name?.trim() || UNNAMED_CALLER, isLocal,
      isSpeaking: p.isSpeaking, micMuted: isLocal ? localMuted : !mic || mic.isMuted, video, // D84: nobody hears someone who sends no microphone
      quality: ratingOf(p.connectionQuality),
    };
  });
}
