/**
 * @file use-held-media.ts
 * @description P1711 D22, D24: the microphone and camera a direct call holds before the engine has its own copy: taken
 * at Call or Accept, shown as the caller's preview, muted or turned off from the ringing screen, and let go once the join
 * is up or has given up. Split from use-direct-call-flow.ts (review round 4, quality ratchet).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { acquireMic, onMicSwitch } from '@/lib/audio/mic-owner';
import { cameraBusy, exactConstraints, openWithWish, rememberDevice, trackDeviceId } from '@/lib/calls/call-devices';
import { CALL_CAMERA_CONSTRAINTS } from '@/lib/calls/use-call';
import { ringLive, stopStream, type Outgoing, type Ref, type Taken } from './direct-call-shared';

/** Review round 6c/6d (Codex 1, Gemini 1): an attempt given up during its camera prompt also lets go the microphone it
 *  took itself (`took`), if that is still the one held; never one another call (an Accept) holds. An Accept (`borrow`)
 *  keeps its own: its abandon path may hand it to a call still connecting (round 5d, Opus N5). */
function giveUpOwnMic(heldMic: Ref<MediaStream | null>, took: MediaStream | null, borrow: boolean): null {
  if (!borrow && took && heldMic.current === took) {
    stopStream(took);
    heldMic.current = null;
  }
  return null;
}

export function useHeldMedia(outRef: Ref<Outgoing | null>, outSeq: Ref<number>) {
  const [preview, setPreview] = useState<MediaStream | null>(null);
  const [cameraRefused, setCameraRefused] = useState(false);
  const [preMuted, setPreMuted] = useState(false);
  const preMutedRef = useRef(false);
  preMutedRef.current = preMuted;
  const heldMic = useRef<MediaStream | null>(null);
  const heldCam = useRef<MediaStream | null>(null);
  const wantVideo = useRef(false);
  const camPending = useRef(false);
  /** A camera switch still opening a camera; a call that connects meanwhile waits for it before it opens its own. */
  const camSwitch = useRef<Promise<unknown> | null>(null);

  /** `keepNote`: the camera note on screen is another call's (a connected one), not the attempt's let go here. */
  const releaseHeld = useCallback((keepNote = false) => {
    stopStream(heldMic.current);
    heldMic.current = null;
    stopStream(heldCam.current);
    heldCam.current = null;
    setPreview(null);
    // Review round 5 (Gemini 2, delta 2): media are let go only when an attempt ends (a connect hands them to the engine
    // without this), so its camera note goes with them and never shows on another call.
    if (!keepNote) setCameraRefused(false);
  }, []);

  /** A Mute chosen while ringing no longer applies (its ring ended, or the join took it). */
  const clearPreMute = useCallback(() => {
    preMutedRef.current = false;
    setPreMuted(false);
  }, []);

  /** Takes the microphone, and the camera for video. Null when the microphone is refused, or when `alive` says the
   *  attempt was cancelled while a permission prompt was open: a device granted after that is stopped at once, never
   *  kept (the cancel's release ran before it existed). `borrow` (an Accept, review round 5d, Opus N4-N7): the video
   *  choice and the camera note are left as they are and only reported, since another call may still own them. */
  const takeMedia = useCallback(async (video: boolean, showPreview: boolean, alive: () => boolean = () => true, borrow = false): Promise<Taken | null> => {
    // Review round 5 (Gemini 2): an earlier call's refusal is cleared before the microphone prompt, not after it.
    if (!borrow) setCameraRefused(false);
    let took: MediaStream | null = null;
    if (!heldMic.current) {
      let mic: MediaStream;
      try {
        mic = await acquireMic();
      } catch {
        return null;
      }
      if (!alive() || heldMic.current) {
        stopStream(mic);
        if (!alive()) return null;
      } else {
        heldMic.current = took = mic;
      }
    }
    const held = heldMic.current;
    if (!held) return null;
    held.getAudioTracks().forEach((t) => (t.enabled = !preMutedRef.current));
    let opened: MediaStream | null = null;
    let refused = false;
    if (video && !heldCam.current) {
      try {
        const cam = await openWithWish('cam', CALL_CAMERA_CONSTRAINTS);
        if (!alive() || heldCam.current) {
          stopStream(cam);
          if (!alive()) return giveUpOwnMic(heldMic, took, borrow);
        } else {
          heldCam.current = opened = cam;
          if (showPreview) setPreview(cam);
        }
      } catch {
        refused = true;
        if (!borrow) setCameraRefused(true);
      }
    }
    const withVideo = video && !!heldCam.current;
    if (!borrow) wantVideo.current = withVideo;
    return { video: withVideo, refused, opened };
  }, []);

  const togglePreMute = useCallback(() => {
    setPreMuted((m) => {
      heldMic.current?.getAudioTracks().forEach((t) => (t.enabled = m));
      return !m;
    });
  }, []);

  const togglePreCamera = useCallback(() => {
    // Review round 2 (Codex 4): a second press while the camera is still opening does nothing, so two cameras never open.
    if (camPending.current) return;
    if (heldCam.current) {
      stopStream(heldCam.current);
      heldCam.current = null;
      wantVideo.current = false;
      setPreview(null);
      return;
    }
    camPending.current = true;
    const attempt = outSeq.current;
    void openWithWish('cam', CALL_CAMERA_CONSTRAINTS)
      .then((s) => {
        camPending.current = false;
        // Ringing ended (or moved on to an outcome, or another attempt) while the camera opened: let it go.
        if (!ringLive(outRef.current) || outSeq.current !== attempt || heldCam.current) {
          stopStream(s);
          return;
        }
        heldCam.current = s;
        wantVideo.current = true;
        setCameraRefused(false);
        setPreview(s);
      })
      .catch(() => {
        camPending.current = false;
        // Review round 3 (Gemini 7): a refusal that arrives after the ringing ended or moved on says nothing about the call
        // on screen now.
        if (ringLive(outRef.current) && outSeq.current === attempt) setCameraRefused(true);
      });
  }, [outRef, outSeq]);

  // P1777: a microphone chosen on the ringing screen moves the held one with it; a Mute chosen there still holds.
  useEffect(() => onMicSwitch((take) => {
    const old = heldMic.current;
    if (!old) return true;
    const next = take();
    next.getAudioTracks().forEach((t) => (t.enabled = !preMutedRef.current));
    heldMic.current = next;
    stopStream(old);
    return true;
  }), []);

  const pickPreCamera = useCallback(async (deviceId: string) => {
    const old = heldCam.current;
    if (!old || camPending.current) {
      if (!old) rememberDevice('cam', deviceId);
      return !old;
    }
    camPending.current = true;
    const open = (id: string) => navigator.mediaDevices.getUserMedia({ video: exactConstraints(id, CALL_CAMERA_CONSTRAINTS) });
    /** Shows `next` in the old one's place. Let go while it opened (the ring ended): never shown. */
    const show = (next: MediaStream) => {
      if (heldCam.current !== old) return stopStream(next), false;
      heldCam.current = next;
      setPreview(next);
      stopStream(old);
      return true;
    };
    // It opened, so it is the choice from now on, also for a call that was answered meanwhile.
    const chosen = (next: MediaStream) => {
      rememberDevice('cam', deviceId);
      return show(next);
    };
    try {
      return chosen(await open(deviceId));
    } catch (e) {
      if (!cameraBusy(e)) return false; // the old camera stays on
      if (heldCam.current !== old) {
        rememberDevice('cam', deviceId); // answered meanwhile: the call opens the choice, or any camera if it cannot
        return false;
      }
      // P1857 R4: this phone holds one camera at a time. The old one goes first, and comes back if the new one fails.
      const before = trackDeviceId(old.getVideoTracks()[0]);
      stopStream(old);
      const next = await open(deviceId).catch(() => null);
      if (next) return chosen(next);
      const back = before && heldCam.current === old ? await open(before).catch(() => null) : null;
      if (back) show(back);
      else if (heldCam.current === old) {
        heldCam.current = null;
        wantVideo.current = false;
        setPreview(null);
        setCameraRefused(true);
      }
      return false;
    } finally {
      camPending.current = false;
    }
  }, []);

  const switchPreCamera = useCallback((deviceId: string): Promise<boolean> => {
    const run = pickPreCamera(deviceId);
    if (!camSwitch.current) {
      camSwitch.current = run;
      const done = () => { camSwitch.current = null; };
      run.then(done, done);
    }
    return run;
  }, [pickPreCamera]);

  return {
    switchPreCamera, camSwitch,
    preview, setPreview, cameraRefused, setCameraRefused, preMuted, preMutedRef, setPreMuted, clearPreMute,
    heldMic, heldCam, wantVideo, releaseHeld, takeMedia, togglePreMute, togglePreCamera,
  };
}

export type HeldMedia = ReturnType<typeof useHeldMedia>;
