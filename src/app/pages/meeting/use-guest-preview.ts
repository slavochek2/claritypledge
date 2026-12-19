/**
 * @file use-guest-preview.ts
 * @description P1825: the guest's own preview before the call. Held by the page (P1809: shown from the first screen on), `shown` while a
 * screen with the tile is up; the microphone choice outlives a screen without it. The mic is a choice only: the page never opens the
 * microphone itself (P1857 D59: only the open device menu does, through its own level meter); the camera opens a video track only
 * when turned on. Every track this page opened is stopped when the tile goes away (effect cleanup) and, synchronously, by `stopAll`
 * before the call starts. P1857 D59: `devices` is what the device menu uses; a pick is remembered where the call reads it
 * (call-devices.ts) and never turns a camera on. D84: "Blocked" follows the browser's setting while the screen is up, and the
 * microphone is on again as it was once it is allowed; the question before the browser's own is use-mic-question.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { cameraBusy, exactConstraints, openWithWish, rememberDevice, trackDeviceId, type DeviceKind } from '@/lib/calls/call-devices';
import { micPermission, watchMicPermission } from '@/lib/calls/mic-permission';
import type { DeviceActions } from '@/app/components/calls/device-menu-model';
import { HINT_BLOCKED, HINT_NO_CAMERA, HINT_NO_MICROPHONE } from './guest-waiting-copy';

/** What the page needs when the host lets the guest in. */
export interface GuestHandle {
  /** The guest's two choices, as they stand now. `micLapsed`: the browser would ask again about the microphone. */
  choices: () => { micOn: boolean; camOn: boolean; micLapsed?: boolean };
  /** Stops every track the page opened, now. */
  stopAll: () => void;
}

/** getUserMedia errors that mean "the person or the browser said no". Anything else (no device, device busy) is "No camera". */
const REFUSED = new Set(['NotAllowedError', 'SecurityError']);

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Two cameras cannot be open together on some phones: these errors on a switch mean "the old one is in the way". */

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

export type GuestPreview = ReturnType<typeof useGuestPreview>;

export function useGuestPreview(handle: MutableRefObject<GuestHandle | null>, shown: boolean) {
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [micHint, setMicHint] = useState<string | null>(null);
  const [camHint, setCamHint] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const choicesRef = useRef({ micOn: true, camOn: false });
  /** The hint turned the microphone off, not the person. */
  const offByHint = useRef(false);
  /** The browser would ask about the microphone, with no yes of this visit still standing: a page opened again while waiting,
   *  a yes for one time only that ran out, or a reset. */
  const micLapsed = useRef(false);
  const saidYes = useRef(false);
  const alive = useRef(true); // false only between the effect's cleanup and its next run
  /** Bumped by every turn-on, turn-off and stop, so a getUserMedia that resolves late knows it is stale. */
  const seq = useRef(0);
  /** A first camera request is waiting for its answer. */
  const pending = useRef(false);
  /** D59: a camera picked while the first one is still opening; the preview changes to it as soon as it is open. */
  const pickedMeanwhile = useRef<string | null>(null);

  const setMic = useCallback((on: boolean) => {
    choicesRef.current.micOn = on;
    setMicOn(on);
  }, []);

  /** The person's own choice: a block lifted later does not turn it around. */
  const chooseMic = useCallback((on: boolean) => {
    offByHint.current = false;
    setMic(on);
  }, [setMic]);

  /** The browser's own question, brought up by a press here, was answered yes. */
  const micAllowed = useCallback(() => {
    saidYes.current = true;
    micLapsed.current = false;
  }, []);

  const hintMic = useCallback((hint: string | null) => {
    setMicHint(hint);
    if (hint) {
      offByHint.current ||= choicesRef.current.micOn;
      setMic(false);
    } else if (offByHint.current) {
      offByHint.current = false;
      setMic(true);
    }
  }, [setMic]);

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
    if (!shown) return;
    alive.current = true;
    const latest = () => ({ ...choicesRef.current, ...(micLapsed.current && { micLapsed: true }) });
    handle.current = { choices: latest, stopAll };
    let live = true;
    void micHintNow().then((hint) => {
      if (live && hint) hintMic(hint);
    });
    void micPermission().then((now) => { if (live && now === 'ask' && !saidYes.current) micLapsed.current = true; });
    const unwatch = watchMicPermission((now) => {
      micLapsed.current = now === 'ask';
      hintMic(now === 'denied' ? HINT_BLOCKED : null);
    });
    return () => {
      live = false;
      unwatch();
      alive.current = false;
      // The choices outlive the screen (a Cancel that races an admit still joins as chosen); the tracks do not.
      const last = latest();
      release();
      setStream(null);
      setCamOn(false);
      handle.current = { choices: () => ({ ...last }), stopAll: () => undefined };
    };
  }, [handle, release, stopAll, hintMic, shown]);

  const toggleMic = useCallback(() => {
    if (!micHint) setMic(!choicesRef.current.micOn);
  }, [micHint, setMic]);

  /** Makes `s` the live preview. Unplugged, or taken by another app: the tile shows it as off (a stop of our own fires no 'ended'). */
  const adopt = useCallback((s: MediaStream) => {
    streamRef.current = s;
    s.getTracks().forEach((t) => t.addEventListener?.('ended', () => streamRef.current === s && stopAll()));
    choicesRef.current.camOn = true;
    setStream(s);
  }, [stopAll]);

  const pickCamera = useCallback(async (deviceId: string): Promise<boolean> => {
    const old = streamRef.current;
    if (!old) { // preview off: only the choice; choosing never turns a camera on
      rememberDevice('cam', deviceId);
      if (pending.current) pickedMeanwhile.current = deviceId;
      return true;
    }
    const oldId = trackDeviceId(old.getVideoTracks?.()[0]);
    const mine = ++seq.current;
    const gone = () => !alive.current || mine !== seq.current || streamRef.current !== old;
    const open = (id: string) => navigator.mediaDevices.getUserMedia({ video: exactConstraints(id) });
    let next: MediaStream | null = null;
    try {
      next = await open(deviceId);
    } catch (e) {
      if (gone()) return false;
      if (cameraBusy(e)) { // this phone cannot hold two cameras: let the old go, then try again
        stopTracks(old);
        try {
          next = await open(deviceId);
        } catch {
          next = null;
        }
        if (gone()) return stopTracks(next), false;
        if (!next) { // put the old one back, or show the camera as off
          try {
            const back = await (oldId ? open(oldId) : openWithWish('cam'));
            if (gone()) return stopTracks(back), false;
            adopt(back);
          } catch {
            stopAll();
          }
          return false;
        }
      } else return false; // the old camera stays on
    }
    if (gone()) { // camera turned off, page gone or call started while this opened
      stopTracks(next);
      return false;
    }
    adopt(next);
    stopTracks(old);
    rememberDevice('cam', deviceId);
    return true;
  }, [adopt, stopAll]);

  const devices = useMemo<DeviceActions>(() => ({
    pick: async (kind: DeviceKind, id: string) => {
      if (kind === 'cam') return pickCamera(id);
      rememberDevice(kind, id);
      return true;
    },
    inUse: (kind) => (kind === 'cam' ? trackDeviceId(streamRef.current?.getVideoTracks?.()[0]) : null),
  }), [pickCamera]);

  const toggleCamera = useCallback(async () => {
    if (streamRef.current) return stopAll();
    if (pending.current) { // a second press while the first is opening cancels it
      pending.current = false;
      seq.current += 1;
      return;
    }
    const mine = ++seq.current;
    pending.current = true;
    pickedMeanwhile.current = null;
    setCamHint(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('no devices', 'NotFoundError');
      const s = await openWithWish('cam'); // P1857 D59: the remembered camera, as a wish
      if (mine === seq.current) pending.current = false;
      if (!alive.current || mine !== seq.current) return stopTracks(s); // turned off, or the page is gone, meanwhile
      adopt(s);
      setCamOn(true);
      const wanted = pickedMeanwhile.current;
      if (wanted && wanted !== trackDeviceId(s.getVideoTracks?.()[0])) await pickCamera(wanted);
    } catch (e) {
      if (mine === seq.current) pending.current = false;
      if (!alive.current || mine !== seq.current) return;
      setCamHint(REFUSED.has((e as { name?: string })?.name ?? '') ? HINT_BLOCKED : HINT_NO_CAMERA);
    }
  }, [stopAll, adopt, pickCamera]);

  return { micOn, camOn, stream, micHint, camHint, toggleMic, toggleCamera, stopAll, devices, setMic: chooseMic, micAllowed, hintMic };
}
