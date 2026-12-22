/**
 * @file use-guest-preview.ts
 * @description P1825: the guest's own preview before the call. Held by the page (P1809: shown from the first screen on), `shown` while a
 * screen with the tile is up; the microphone choice outlives a screen without it. P1857 D105: the microphone is open while it is on
 * and the browser allows it (use-mic-hearing.ts; it replaced D59's "a choice only"); the camera opens a video track only when turned
 * on. Every track this page opened is stopped when the tile goes away (effect cleanup) and, synchronously, by the handle's `stopAll`
 * before the call starts. P1857 D59: `devices` is what the device menu uses; a pick is remembered where the call reads it
 * (call-devices.ts) and never turns a camera on. D84: what the browser blocks follows its setting while the screen is up, and the
 * microphone is on again as it was once it is allowed; the question before the browser's own is use-mic-question.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { cameraBusy, exactConstraints, openWithWish, rememberDevice, trackDeviceId, type DeviceKind } from '@/lib/calls/call-devices';
import { watchMicPermission, type MicPermission } from '@/lib/calls/mic-permission';
import type { DeviceActions } from '@/app/components/calls/device-menu-model';
import { switchMic } from '@/lib/audio/mic-owner';
import { HINT_ALLOW_MIC, HINT_BLOCKED, HINT_NO_CAMERA, HINT_NO_MICROPHONE } from './guest-waiting-copy';
import { useMicHearing } from './use-mic-hearing';

/** What the page needs when the host lets the guest in. */
export interface GuestHandle {
  /** The guest's two choices, as they stand now. `micAllowed`: the browser is known to say yes, so opening the microphone asks nothing. */
  choices: () => { micOn: boolean; camOn: boolean; micAllowed: boolean };
  /** Stops every track the page opened, now. */
  stopAll: () => void;
}

/** getUserMedia errors that mean "the person or the browser said no". Anything else (no device, device busy) is "No camera". */
const REFUSED = new Set(['NotAllowedError', 'SecurityError']);

export const wasRefused = (e: unknown): boolean => REFUSED.has((e as { name?: string })?.name ?? '');

function stopTracks(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Two cameras cannot be open together on some phones: these errors on a switch mean "the old one is in the way". */

/** Reads the two non-prompting hints. Each API may be missing or throw: then no hint. */
async function micHintNow(): Promise<string | null> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (status?.state === 'denied') return HINT_ALLOW_MIC;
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
  /** What the browser says about the microphone; null until it is read. Kept by use-mic-question.ts (`knowMic`), which also
   *  hears every change of the browser's setting, after the hint is settled. */
  const [micSays, setMicSays] = useState<MicPermission | null>(null);
  const micAllowed = useRef(false);
  const knowMic = useCallback((now: MicPermission) => {
    micAllowed.current = now === 'granted';
    setMicSays(now);
  }, []);
  const onMicPermission = useRef<((now: MicPermission) => void) | null>(null);
  const alive = useRef(true); // false only between the effect's cleanup and its next run
  /** Bumped by every turn-on, turn-off and stop, so a getUserMedia that resolves late knows it is stale. */
  const seq = useRef(0);
  /** A first camera request is waiting for its answer. */
  const pending = useRef(false);
  /** D59: a camera picked while the first one is still opening; the preview changes to it as soon as it is open. */
  const pickedMeanwhile = useRef<string | null>(null);

  /** Wanted on, but it could not be opened, or it went away; until the next try. */
  const micGone = useRef(false);
  const setMic = useCallback((on: boolean) => {
    micGone.current = false;
    choicesRef.current.micOn = on;
    setMicOn(on);
  }, []);

  /** The person's own choice: a block lifted later does not turn it around. */
  const chooseMic = useCallback((on: boolean) => {
    offByHint.current = false;
    setMic(on);
  }, [setMic]);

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

  // D105: open while the tile shows, the browser allows it and the person wants it on.
  const wantsMic = shown && micOn && !micHint && micSays === 'granted';
  const { live: micLive, failed: micFailed, speaking, release: releaseMic, again } = useMicHearing(wantsMic, (e) => {
    if (!wasRefused(e)) { // busy, or unplugged: the tile shows it off, so the call begins with it off
      micGone.current = true;
      return;
    }
    knowMic('denied');
    hintMic(HINT_ALLOW_MIC);
  });
  const retryMic = useCallback(() => {
    micGone.current = false;
    again();
  }, [again]);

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
    const latest = () => ({ ...choicesRef.current, micOn: choicesRef.current.micOn && !micGone.current, micAllowed: micAllowed.current });
    handle.current = { choices: latest, stopAll: () => { stopAll(); releaseMic(); } };
    let live = true;
    void micHintNow().then((hint) => {
      if (live && hint) hintMic(hint);
    });
    const unwatch = watchMicPermission((now) => {
      hintMic(now === 'denied' ? HINT_ALLOW_MIC : null);
      onMicPermission.current?.(now);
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
  }, [handle, release, stopAll, releaseMic, hintMic, shown]);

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
      if (kind === 'mic' && micLive) return switchMic(id); // the open one changes to it, and the level in the menu too
      rememberDevice(kind, id);
      if (kind === 'mic' && micFailed) retryMic(); // another one in the place of the one that went away
      return true;
    },
    inUse: (kind) => (kind === 'cam' ? trackDeviceId(streamRef.current?.getVideoTracks?.()[0]) : null),
  }), [pickCamera, micLive, micFailed, retryMic]);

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
      setCamHint(wasRefused(e) ? HINT_BLOCKED : HINT_NO_CAMERA);
    }
  }, [stopAll, adopt, pickCamera]);

  /** Under the microphone: what stands in its way. "Allow microphone" once the browser said it was never asked, or said no. */
  const micLine = micHint ?? (micSays === 'ask' ? HINT_ALLOW_MIC : micFailed ? HINT_NO_MICROPHONE : null);
  return {
    /** What the person wants, and what is so: sound comes in. */
    micOn, micLive, speaking, micLine, camOn, stream, micHint, camHint, toggleCamera, stopAll, devices,
    setMic: chooseMic, hintMic, micAllowed, knowMic, retryMic, onMicPermission,
  };
}
