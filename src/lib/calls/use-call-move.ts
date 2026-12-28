/**
 * @file use-call-move.ts
 * @description P1908: the moves between the main room and its breakout rooms, split from useCall (quality ratchet). The steps
 * load with the engine (call-move.ts); this hook owns the state they write and the one move at a time.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CALL_ROOM_OPTIONS, MAIN_PLACE, callConnectOptions, type CallFailure, type CallPlace, type CallRoom, type CallStatus, type CallTile, type MovedPlace, type Session, type UseCall, type UseCallOptions } from './call-config';
import { setCallPlace } from '@/lib/audio/call-place-signal';
import { keepPassTerms, type CallPass } from './call-pass';
import { runtime } from './call-loader';
import type { CallRefs, CameraSetters } from './use-camera-toggle';

type RoomWriters = Pick<Parameters<ReturnType<typeof runtime>['wireRoomEvents']>[1], 'setAudioBlocked' | 'setShare' | 'setRemoteGone'>;

interface MoveDeps extends RoomWriters {
  onRoomGone: UseCallOptions['onRoomGone'];
  end: (to: 'idle' | CallFailure) => Promise<void>;
  move: (next: CallStatus) => void;
  setMuted: (muted: boolean) => void;
  setHostMuted: (muted: boolean) => void;
  setTiles: (tiles: CallTile[]) => void;
  camera: CameraSetters;
  onJoined: (room: CallRoom, s: Session) => void;
}

/** While a move runs, a press on the camera, "ask again" or the share waits: each belongs to a room. */
function holdDevices(s: Session, held: boolean) {
  s.cameraBusy = held;
  s.micBusy = held;
  s.shareBusy = held;
}

export function useCallMove(refs: CallRefs, status: CallStatus, d: MoveDeps) {
  const { session, gen, statusRef, depsRef, muteKey, limits } = refs;
  const [place, setPlaceState] = useState<CallPlace>(MAIN_PLACE);
  const [moving, setMoving] = useState<UseCall['moving']>(null);
  const latest = useRef(d);
  latest.current = d;

  /** `conversationId` and `pass`: at the join, what the pass of a later move is asked with. */
  const setPlace = useCallback((s: Session, next: CallPlace, conversationId?: string, pass?: CallPass) => {
    s.place = next;
    if (conversationId) [s.conversationId, s.callId] = [conversationId, pass?.callId ?? null];
    setCallPlace(next.room ?? s.callId);
    setPlaceState(next);
  }, []);
  const resetPlace = useCallback(() => {
    setCallPlace(null);
    setPlaceState(MAIN_PLACE);
    setMoving(null);
  }, []);

  const goneRef = useRef<(s: Session, why: 'idle' | CallFailure) => boolean>(() => false);
  /** One engine room's events, for the join and for each move. Returns the playback reader. */
  const wire = useCallback((s: Session, room: CallRoom, stale: () => boolean) => {
    const rt = runtime();
    const { move, end, setMuted, setTiles, setHostMuted, setAudioBlocked, setShare, setRemoteGone } = latest.current;
    return rt.wireRoomEvents(room, {
      mine: s, stale, move, setTiles, setAudioBlocked, setShare, setRemoteGone,
      // A room that is gone is not always the end of the call.
      endMine: (to) => { if (session.current === s && !goneRef.current(s, to)) void end(to); },
      onHostMuted: () => rt.hostMuteSteps(s, muteKey, setMuted, setTiles, () => setHostMuted(true)),
    });
  }, [session, muteKey]);

  const moveTo = useCallback(async (to: string | null, opts?: { quiet?: boolean }): Promise<MovedPlace | null> => {
    const { setMuted, setTiles, camera } = latest.current;
    const { setCameraOn, setCameraError, setCameraSendFailed } = camera;
    const s = session.current;
    const { conversationId, callId } = s;
    const up = statusRef.current === 'in-call' || statusRef.current === 'reconnecting';
    if (!up || s.moving || s.ending || !conversationId || !callId) return null;
    const rt = runtime();
    const myGen = gen.current;
    const live = () => gen.current === myGen && session.current === s && !s.ending;
    s.moving = true;
    setMoving({ to, quiet: opts?.quiet === true });
    let onPlayback: ReturnType<typeof wire> = () => undefined;
    const view = { setCameraOn, setCameraError, setCameraSendFailed, setTiles };
    try {
      const end = await rt.moveSteps({
        s, to, quiet: opts?.quiet === true, live,
        requestPass: (room, missed) => {
          setCallPlace(null); // the old room is left: what is said until the next one is reached belongs to no room
          return depsRef.current.requestPass(conversationId, s.abort.signal, true, room, true, missed);
        },
        roomsClosed: (room, refused) => {
          // This page's own pass is the newest there is, so the copy never reads as another device's.
          const answer = latest.current.onRoomGone?.(refused ? 'ended' : 'removed', { ...s.place, room, seat: Number.MAX_SAFE_INTEGER });
          return typeof answer === 'object' && answer.quiet;
        },
        onQuiet: () => setMoving({ to: null, quiet: true }),
        openRoom: () => {
          holdDevices(s, true);
          const room = depsRef.current.createRoom(CALL_ROOM_OPTIONS);
          s.room = room;
          onPlayback = wire(s, room, () => !live());
          return room;
        },
        connect: (room, pass) => {
          keepPassTerms(s, pass);
          return room.connect(pass.url, pass.token, callConnectOptions(limits.current.forceRelay));
        },
        sendMic: (room) => rt.publishMic(room, s.clone as MediaStreamTrack, s, depsRef.current.wrapMicTrack, () => !live()),
        mute: (byHost) => rt.hostMuteSteps(s, muteKey, setMuted, setTiles, () => { if (byHost) latest.current.setHostMuted(true); }),
        onCameraOff: (failed) => {
          setCameraOn(false);
          if (!failed) return;
          setCameraError(true);
          setCameraSendFailed(true);
        },
      }, callId);
      if (end.kind === 'stale') return null;
      if (end.kind === 'ended') {
        await latest.current.end(end.reason);
        return null;
      }
      const { room } = end;
      if (s.cameraSource) rt.bindCamera(s, room, s.cameraSource, () => live() && s.room === room, view);
      setPlace(s, end.place);
      setMuted(s.muted);
      setTiles(rt.tilesOf(room, s.muted));
      latest.current.onJoined(room, s);
      onPlayback();
      latest.current.move('in-call');
      return end.refused ? { ...end.place, refused: true } : end.place;
    } finally {
      holdDevices(s, false);
      s.moving = false;
      if (session.current === s) setMoving(null);
    }
  }, [setPlace, wire, session, gen, statusRef, depsRef, muteKey, limits]);

  /** The engine closed this page's room, or took the page out of it. True when that is not the end of the call here. */
  const roomGone = useCallback((s: Session, why: 'idle' | CallFailure): boolean => {
    if (s.moving) {
      s.room = null; // the move under way finds the room it was entering gone, and tries again
      return true;
    }
    if (why !== 'ended' && why !== 'removed') return false;
    const answer = latest.current.onRoomGone?.(why, s.place) ?? 'end';
    if (answer === 'end') return false;
    if (answer === 'taken_over') void latest.current.end('taken_over');
    else void moveTo(null, answer);
    return true;
  }, [moveTo]);
  goneRef.current = roomGone;

  const takenOver = useCallback(() => latest.current.end('taken_over'), []);
  const up = status === 'in-call' || status === 'reconnecting';
  const over = status === 'idle' || status === 'failed' || status === 'leaving';
  useEffect(() => { if (over) setCallPlace(null); }, [over]);
  return { places: { place: up ? place : MAIN_PLACE, moving: up ? moving : null, moveTo, takenOver }, setPlace, resetPlace, wire };
}
