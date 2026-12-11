/**
 * @file use-guest-preview.ts
 * @description P1825: the guest's own preview while they wait to be let in. The mic is a choice only (the page never opens the
 * microphone); the camera opens a video track only when turned on. Every track this page opened is stopped when the
 * waiting screen goes away (effect cleanup) and, synchronously, by `stopAll` before the call starts.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { HINT_BLOCKED, HINT_NO_CAMERA, HINT_NO_MICROPHONE } from './guest-waiting-copy';

/** What the page needs from the waiting screen when the host lets the guest in. */
export interface GuestHandle {
  /** The guest's two choices, as they stand now. */
  choices: () => { micOn: boolean; camOn: boolean };
  /** Stops every track the page opened, now. */
  stopAll: () => void;
}

/** getUserMedia errors that mean "the person or the browser said no". Anything else (no device, device busy) is "No camera". */
const REFUSED = new Set(['NotAllowedError', 'SecurityError']);

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Reads the two non-prompting hints. Each API may be missing or throw: then no hint. */
async function micHintNow(): Promise<string | null> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (status?.state === 'denied') return HINT_BLOCKED;
  } catch {
    /* no hint */
  }
  try {
    const devices = await navigator.mediaDevices?.enumerateDevices();
    if (devices && !devices.some((d) => d.kind === 'audioinput')) return HINT_NO_MICROPHONE;
  } catch {
    /* no hint */
  }
  return null;
}

export function useGuestPreview(handle: MutableRefObject<GuestHandle | null>) {
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [micHint, setMicHint] = useState<string | null>(null);
  const [camHint, setCamHint] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const choicesRef = useRef({ micOn: true, camOn: false });
  const alive = useRef(true); // false only between the effect's cleanup and its next run
  /** Bumped by every turn-on, turn-off and stop, so a getUserMedia that resolves late knows it is stale. */
  const seq = useRef(0);
  /** A first camera request is waiting for its answer. */
  const pending = useRef(false);

  const release = useCallback(() => {
    seq.current += 1;
    pending.current = false;
    stopTracks(streamRef.current);
    streamRef.current = null;
    choicesRef.current.camOn = false;
  }, []);

  const stopAll = useCallback(() => {
    release();
    if (alive.current) {
      setStream(null);
      setCamOn(false);
    }
  }, [release]);

  useEffect(() => {
    alive.current = true;
    const latest = () => ({ ...choicesRef.current });
    handle.current = { choices: latest, stopAll };
    let live = true;
    void micHintNow().then((hint) => {
      if (!live || !hint) return;
      choicesRef.current.micOn = false;
      setMicOn(false);
      setMicHint(hint);
    });
    return () => {
      live = false;
      alive.current = false;
      // The choices outlive the screen (a Cancel that races an admit still joins as chosen); the tracks do not.
      const last = latest();
      release();
      handle.current = { choices: () => ({ ...last }), stopAll: () => undefined };
    };
  }, [handle, release, stopAll]);

  const toggleMic = useCallback(() => {
    if (micHint) return;
    setMicOn((on) => {
      choicesRef.current.micOn = !on;
      return !on;
    });
  }, [micHint]);

  const toggleCamera = useCallback(async () => {
    if (streamRef.current) return stopAll();
    if (pending.current) { // a second press while the first is opening cancels it
      pending.current = false;
      seq.current += 1;
      return;
    }
    const mine = ++seq.current;
    pending.current = true;
    setCamHint(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('no devices', 'NotFoundError');
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      if (mine === seq.current) pending.current = false;
      if (!alive.current || mine !== seq.current) return stopTracks(s); // turned off, or the page is gone, meanwhile
      streamRef.current = s;
      choicesRef.current.camOn = true;
      setStream(s);
      setCamOn(true);
    } catch (e) {
      if (mine === seq.current) pending.current = false;
      if (!alive.current || mine !== seq.current) return;
      setCamHint(REFUSED.has((e as { name?: string })?.name ?? '') ? HINT_BLOCKED : HINT_NO_CAMERA);
    }
  }, [stopAll]);

  return { micOn, camOn, stream, micHint, camHint, toggleMic, toggleCamera };
}
