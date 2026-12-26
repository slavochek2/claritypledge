/**
 * @file call-join.ts
 * @description P1688: the pieces of joining a call that wire an open room to its attempt: room events,
 * remote audio elements, and the call's time and hidden-page limits. Plain functions that take what
 * they need; the hook in use-call.ts owns every state write.
 */
import { DisconnectReason, RoomEvent, Track } from 'livekit-client';
import {
  ROOM_EVENTS,
  tilesOf,
  type CallFailure,
  type CallRoom,
  type CallStatus,
  type CallTile,
  type RemoteAudio,
  type RemoteGone,
  type CallShare,
  callLimitDelayMs,
} from './call-engine';
import { shareOf, stopShare } from './call-share';
import type { Session } from './call-session';
import { applySpeaker } from './call-devices';

/** Never used: the hidden limit is not armed when it is null. Present only so the timer's type is a number. */
const HIDDEN_FALLBACK_MS = 2 * 60 * 1000;

/** What the hook hands to the join steps: the attempt, its staleness check and the state writers. */
export interface JoinHooks {
  mine: Session;
  stale: () => boolean;
  move: (next: CallStatus) => void;
  endMine: (to: 'idle' | CallFailure) => void;
  setTiles: (tiles: CallTile[]) => void;
  setAudioBlocked: (blocked: boolean) => void;
  /** P1780: the share on show, and whether this page is sharing. */
  setShare: (share: CallShare | null, sharing: boolean) => void;
  /** P1793: who else went from the call last and how (null once someone joins). */
  setRemoteGone: (gone: RemoteGone | null) => void;
  /** P1865: the server muted this person's microphone and the person had not (a press sets `mine.muted` first). */
  onHostMuted: () => void;
}

/** P1793: a person who pressed Leave or closed their page is reported as the client's own disconnect; anything else
 *  (a lost connection timed out by the server, or no reason given) reads as dropped, so the one who stays waits. */
export function remoteGoneOf(identity: string, reason: DisconnectReason | undefined, at = Date.now()): RemoteGone {
  return { identity, dropped: reason !== DisconnectReason.CLIENT_INITIATED, at };
}

/** The limits the hook last rendered with. Read at the moment each is needed, never captured earlier. */
export interface LimitsRef {
  readonly current: { maxCallMs: number; hiddenMaxMs: number | null; forceRelay: boolean };
}

/** The server's clock decides when the time is over; this device's may be a little behind it. */
const OWN_TIME_SLACK_MS = 60_000;
/** The server looks once a minute. Someone still in the call well after their time was let stay (a seat came free, the host
 *  upgraded), so a removal later than this has another reason. */
const OWN_TIME_REMOVAL_MS = 3 * 60_000;

/** P1892: a removal at the end of this person's own time in a Free host's call, which the pass named when they joined. The
 *  engine reports every removal alike. Decided once, when it arrives: a reason worked out later would change on the screen. */
function ownTimeOver(endsMs: number | null, nowMs: number): boolean {
  return endsMs !== null && nowMs >= endsMs - OWN_TIME_SLACK_MS && nowMs <= endsMs + OWN_TIME_REMOVAL_MS;
}

/** P1711 D8: what the engine's own disconnect reason means for this person. Anything else is a lost connection. */
export function endFromDisconnect(reason: DisconnectReason | undefined, ownTimeEndsMs: number | null = null, nowMs = Date.now()): CallFailure {
  switch (reason) {
    case DisconnectReason.DUPLICATE_IDENTITY:
      return 'taken_over';
    case DisconnectReason.PARTICIPANT_REMOVED:
      return ownTimeOver(ownTimeEndsMs, nowMs) ? 'own_time_over' : 'removed';
    case DisconnectReason.ROOM_DELETED:
      return 'ended';
    default:
      return 'connection_lost';
  }
}

/** The slice of an incoming video track `cameraWaitsForScreen` uses. */
interface RemoteCamera {
  kind: string;
  source: string;
  attach: (el: HTMLMediaElement) => unknown;
  detach: (el: HTMLMediaElement) => unknown;
}

/**
 * P1892: other people's cameras arrive only while they are on screen. The engine's adaptive stream does this for a
 * camera that has been drawn, but it first looks at a camera's visibility when an element is attached, so one that was
 * never on this page kept arriving. Attaching an element that is not in the page makes it look now: it finds nothing on
 * screen and pauses the camera, and the tile's own attach resumes it.
 * Not `setSubscribed(false)`: the tile draws only a track that exists, so nothing would ever ask for it back. Not
 * `setEnabled(false)`: that choice overrides the engine's own visibility handling for good.
 */
export function cameraWaitsForScreen(track: RemoteCamera): void {
  const off = document.createElement('video');
  track.attach(off);
  track.detach(off);
}

/**
 * Registers every room listener of this attempt (each one unregistered by the attempt's teardown) and
 * returns the playback-status reader, which the caller also runs once when the call is up.
 */
export function wireRoomEvents(room: CallRoom, h: JoinHooks): () => void {
  const { mine, move, endMine, setTiles, setAudioBlocked, setShare, setRemoteGone, onHostMuted } = h;
  // P1908: an event of the engine room this page has moved on from says nothing of the call.
  const stale = () => h.stale() || mine.room !== room;
  setRemoteGone(null); // P1793: a new attempt starts with nobody gone (read only while in a call)
  // Read after the engine finishes handling the event: it can drop a publication just after emitting
  // (a remote camera that was turned off was still drawn when the tiles were read inside the event).
  const refresh = () => {
    queueMicrotask(() => {
      if (stale()) return;
      setTiles(tilesOf(room, mine.muted));
      // P1780 D2: a newer share from someone else stops this page's own.
      const seen = shareOf(room, mine);
      if (seen.stopLocal && !mine.shareBusy) {
        mine.shareBusy = true;
        void stopShare(mine, room).finally(() => {
          mine.shareBusy = false;
          if (!stale()) {
            const after = shareOf(room, mine);
            setShare(after.share, after.sharing);
          }
        });
      }
      setShare(seen.share, seen.sharing && !seen.stopLocal);
    });
  };
  const onPlayback = () => {
    if (!stale()) setAudioBlocked(!room.canPlaybackAudio);
  };
  for (const ev of ROOM_EVENTS) {
    room.on(ev, refresh);
    mine.roomDetach.push(() => room.off(ev, refresh));
  }
  // Remote audio only plays once attached to an element; the call owns those elements.
  const onAudioIn = (track: RemoteAudio) => {
    if (stale() || track.kind !== Track.Kind.Audio || mine.audio.has(track)) return;
    const el = track.attach();
    void applySpeaker(el); // P1777: the remembered speaker, where the browser can choose one
    mine.audio.set(track, el);
    document.body.appendChild(el);
  };
  // P1892: a camera nobody has drawn yet is not received (cameraWaitsForScreen).
  const onCameraIn = (track: RemoteCamera) => {
    if (!stale() && track.kind === Track.Kind.Video && track.source === Track.Source.Camera) cameraWaitsForScreen(track);
  };
  const onAudioOut = (track: RemoteAudio) => {
    const el = mine.audio.get(track);
    if (!el) return;
    mine.audio.delete(track);
    track.detach(el);
    el.remove();
  };
  const onReconnecting = () => {
    if (!stale()) move('reconnecting');
  };
  const onReconnected = () => {
    if (!stale()) move('in-call');
  };
  const onDisconnected = (reason?: DisconnectReason) => {
    if (!stale()) endMine(endFromDisconnect(reason, mine.ownTimeEndsMs));
  };
  const onPersonGone = (p: { identity: string }, reason?: DisconnectReason) => {
    if (!stale()) setRemoteGone(remoteGoneOf(p.identity, reason));
  };
  const onPersonIn = () => {
    if (!stale()) setRemoteGone(null);
  };
  // P1865: our own press sets `mine.muted` before the engine says so, so only a mute the person did not press gets through.
  const onTrackMuted = (pub: { source?: string }, who: unknown) => {
    if (stale() || who !== room.localParticipant || pub.source !== Track.Source.Microphone || mine.muted || mine.ending) return;
    onHostMuted();
  };
  const handlers: [string, (...args: never[]) => void][] = [
    [RoomEvent.TrackMuted, onTrackMuted as never],
    [RoomEvent.TrackSubscribed, onAudioIn as never],
    [RoomEvent.TrackSubscribed, onCameraIn as never],
    [RoomEvent.TrackUnsubscribed, onAudioOut as never],
    [RoomEvent.AudioPlaybackStatusChanged, onPlayback],
    [RoomEvent.Reconnecting, onReconnecting],
    [RoomEvent.Reconnected, onReconnected],
    [RoomEvent.Disconnected, onDisconnected as never],
    [RoomEvent.ParticipantDisconnected, onPersonGone as never],
    [RoomEvent.ParticipantConnected, onPersonIn],
  ];
  for (const [ev, fn] of handlers) {
    room.on(ev as never, fn as never);
    mine.roomDetach.push(() => room.off(ev as never, fn as never));
  }
  return onPlayback;
}

/**
 * Starts the call's time limit, then the hidden-page limit unless it is off (null: a room call, P1711 D7).
 * Both are ended by the attempt's teardown. P1787: `meetingLatestEnd` is the pass's event-meeting latest end (unix
 * seconds; absent for any other call): the limit never fires before it (callLimitDelayMs). Returns whether the call is
 * an event meeting, which turns on the alone check.
 */
export function startCallLimits(mine: Session, endMine: JoinHooks['endMine'], limits: LimitsRef, meetingLatestEnd?: number): boolean {
  mine.meetingLatestEndMs = typeof meetingLatestEnd === 'number' && Number.isFinite(meetingLatestEnd) ? meetingLatestEnd * 1000 : null;
  // P1787: an event meeting's limit never fires before its latest possible end (call-config.ts callLimitDelayMs).
  mine.timers.push(setTimeout(() => endMine('time_limit'), callLimitDelayMs(limits.current.maxCallMs, mine.meetingLatestEndMs, Date.now())));
  const meeting = mine.meetingLatestEndMs !== null;
  if (limits.current.hiddenMaxMs === null) return meeting;
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenTimer ??= setTimeout(() => endMine('hidden_limit'), limits.current.hiddenMaxMs ?? HIDDEN_FALLBACK_MS);
    } else if (hiddenTimer) {
      clearTimeout(hiddenTimer);
      hiddenTimer = null;
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  mine.detach.push(() => {
    document.removeEventListener('visibilitychange', onVisibility);
    if (hiddenTimer) clearTimeout(hiddenTimer);
  });
  onVisibility();
  return meeting;
}
