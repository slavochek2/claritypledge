/**
 * @file call-join.ts
 * @description P1688: the pieces of joining a call that wire an open room to its attempt: room events,
 * remote audio elements, and the call's time and hidden-page limits. Plain functions that take what
 * they need; the hook in use-call.ts owns every state write.
 */
import { RoomEvent, Track } from 'livekit-client';
import {
  ROOM_EVENTS,
  tilesOf,
  type CallFailure,
  type CallRoom,
  type CallStatus,
  type CallTile,
  type RemoteAudio,
} from './call-engine';
import type { Session } from './call-session';

/** What the hook hands to the join steps: the attempt, its staleness check and the state writers. */
export interface JoinHooks {
  mine: Session;
  stale: () => boolean;
  move: (next: CallStatus) => void;
  endMine: (to: 'idle' | CallFailure) => void;
  setTiles: (tiles: CallTile[]) => void;
  setAudioBlocked: (blocked: boolean) => void;
}

/** The limits the hook last rendered with. Read at the moment each is needed, never captured earlier. */
export interface LimitsRef {
  readonly current: { maxCallMs: number; hiddenMaxMs: number; forceRelay: boolean };
}

/**
 * Registers every room listener of this attempt (each one unregistered by the attempt's teardown) and
 * returns the playback-status reader, which the caller also runs once when the call is up.
 */
export function wireRoomEvents(room: CallRoom, h: JoinHooks): () => void {
  const { mine, stale, move, endMine, setTiles, setAudioBlocked } = h;
  // Read after the engine finishes handling the event: it can drop a publication just after emitting
  // (a remote camera that was turned off was still drawn when the tiles were read inside the event).
  const refresh = () => {
    queueMicrotask(() => {
      if (!stale()) setTiles(tilesOf(room, mine.muted));
    });
  };
  const onPlayback = () => {
    if (!stale()) setAudioBlocked(!room.canPlaybackAudio);
  };
  for (const ev of ROOM_EVENTS) {
    room.on(ev, refresh);
    mine.detach.push(() => room.off(ev, refresh));
  }
  // Remote audio only plays once attached to an element; the call owns those elements.
  const onAudioIn = (track: RemoteAudio) => {
    if (stale() || track.kind !== Track.Kind.Audio || mine.audio.has(track)) return;
    const el = track.attach();
    mine.audio.set(track, el);
    document.body.appendChild(el);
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
  const onDisconnected = () => {
    if (!stale()) endMine('connection_lost');
  };
  const handlers: [string, (...args: never[]) => void][] = [
    [RoomEvent.TrackSubscribed, onAudioIn as never],
    [RoomEvent.TrackUnsubscribed, onAudioOut as never],
    [RoomEvent.AudioPlaybackStatusChanged, onPlayback],
    [RoomEvent.Reconnecting, onReconnecting],
    [RoomEvent.Reconnected, onReconnected],
    [RoomEvent.Disconnected, onDisconnected],
  ];
  for (const [ev, fn] of handlers) {
    room.on(ev as never, fn as never);
    mine.detach.push(() => room.off(ev as never, fn as never));
  }
  return onPlayback;
}

/** Starts the call's time limit, then the hidden-page limit. Both are ended by the attempt's teardown. */
export function startCallLimits(mine: Session, endMine: JoinHooks['endMine'], limits: LimitsRef): void {
  mine.timers.push(setTimeout(() => endMine('time_limit'), limits.current.maxCallMs));
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenTimer ??= setTimeout(() => endMine('hidden_limit'), limits.current.hiddenMaxMs);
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
}
