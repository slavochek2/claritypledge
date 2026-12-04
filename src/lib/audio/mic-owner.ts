/**
 * @file mic-owner.ts
 * @description P1688: one microphone opening per tab. Room capture and a call both take their
 * audio here, so whichever starts first opens the device and the other gets a copy of the same
 * track instead of opening it a second time (on phones a second opening can silence the first).
 *
 * The contract rests on how the browser treats copies: a track made with `clone()` shares the
 * source, and the source is released only when EVERY track on it has been stopped. So each
 * consumer keeps stopping its own tracks exactly as it did before, and neither can end the
 * other's audio. Nothing here counts references; it only remembers which tracks are still live so
 * the next caller has something to copy.
 *
 * With one consumer this is the same `getUserMedia({ audio: true })` room capture always made,
 * and the stream handed back is the one the browser returned.
 */

import { exactConstraints, openWithWish, rememberDevice } from '@/lib/calls/call-devices';

/** Tracks handed out that may still be live. Stopped ones are dropped on the next acquire. */
const handedOut = new Set<MediaStreamTrack>();

/** The device being opened right now, so two starts in the same moment share one opening. */
let opening: Promise<MediaStream> | null = null;

function liveTrack(): MediaStreamTrack | null {
  let found: MediaStreamTrack | null = null;
  // Every entry is checked, not only up to the first live one, so stopped copies do not pile up
  // behind a long-lived track. P1777: the NEWEST live track is copied, so after a device switch a
  // new consumer gets the chosen microphone even while an old copy is still being let go.
  for (const track of handedOut) {
    // A track that cannot be copied cannot be shared: forget it and let the caller open the
    // device, which is what happened before this module existed.
    if (track.readyState === 'live' && typeof track.clone === 'function') found = track;
    else handedOut.delete(track);
  }
  return found;
}

function copyOf(track: MediaStreamTrack): MediaStream {
  const copy = track.clone();
  // A copy inherits the source's on/off state. Each consumer mutes only its own track, so a new
  // one always starts switched on: a muted call must not hand the transcript a silent copy.
  copy.enabled = true;
  handedOut.add(copy);
  return new MediaStream([copy]);
}

/**
 * Returns an audio stream the caller owns: stop its tracks when done, as with `getUserMedia`.
 * Rejects exactly as `getUserMedia` does (permission refused, no device).
 */
export async function acquireMic(): Promise<MediaStream> {
  // Copy a live track; or wait for an opening in flight and look again (its owner may have
  // abandoned and stopped it, or it may have failed); or open the device ourselves. Each pass
  // waits on a promise that settles, so the loop always moves forward.
  for (;;) {
    const live = liveTrack();
    if (live) return copyOf(live);
    if (!opening) break;
    try {
      await opening;
    } catch {
      // The other caller's opening failed; it reports that itself. Fall through and try our own.
    }
  }
  // P1777: the remembered microphone as a WISH ({ ideal }), and once more with plain { audio: true }
  // if that request fails: a stale id after an unplug must never fail the opening (room-capture-context,
  // the USB-C microphone entry). With nothing remembered this is the plain request it always was.
  const mine = openWithWish('mic');
  opening = mine;
  try {
    const stream = await mine;
    // getTracks, as room capture uses: the request is audio-only, so every track is the microphone.
    for (const track of stream.getTracks()) handedOut.add(track);
    return stream;
  } finally {
    if (opening === mine) opening = null;
  }
}

/** A consumer that follows a switch made by hand. `take` hands it its own copy of the new microphone (call it at most
 *  once, synchronously); it then lets go of its old tracks itself. Resolves false when it could not move (it keeps the
 *  old one, and has stopped any copy it took). */
export type MicSwitchListener = (take: () => MediaStream) => Promise<boolean> | boolean;
const switchListeners = new Set<MicSwitchListener>();
/** Listeners that follow the switch only once every other listener took it (the transcript): a refused call switch then
 *  leaves the whole tab on the old microphone, never the call on one and the transcript on another. */
const followListeners = new Set<MicSwitchListener>();

export function onMicSwitch(listener: MicSwitchListener, opts?: { follow?: boolean }): () => void {
  const set = opts?.follow ? followListeners : switchListeners;
  set.add(listener);
  return () => set.delete(listener);
}

let switching: Promise<boolean> | null = null;

/**
 * P1777 D1: a microphone chosen by hand. Opens exactly that device FIRST, so a refusal or a missing device changes
 * nothing; then every consumer (a call, the transcript, a ringing call's held microphone) moves to a copy of it together,
 * and lets go of its old copy, so no silent copy stays on the old device. True when the device opened and no consumer
 * refused; the choice is remembered only then. No consumer: only the choice is remembered (the next opening uses it).
 */
export async function switchMic(deviceId: string): Promise<boolean> {
  while (switching) await switching.catch(() => false);
  const run = (async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: exactConstraints(deviceId) });
    } catch {
      return false;
    }
    const source = stream.getAudioTracks()[0];
    if (!source) {
      stream.getTracks().forEach((t) => t.stop());
      return false;
    }
    const take = () => copyOf(source);
    const runAll = (set: Set<MicSwitchListener>) => Promise.all([...set].map(async (listener) => {
      try {
        return await listener(take);
      } catch {
        return false;
      }
    }));
    const first = await runAll(switchListeners);
    const results = first.every(Boolean) ? first.concat(await runAll(followListeners)) : first;
    // The copies hold the device open; the opening itself is let go (a source is released once every track on it stops).
    stream.getTracks().forEach((t) => t.stop());
    const ok = results.every(Boolean);
    if (ok) rememberDevice('mic', deviceId);
    return ok;
  })();
  switching = run;
  try {
    return await run;
  } finally {
    if (switching === run) switching = null;
  }
}

/**
 * P1711 D2: a call holds this tab's microphone. While set, the composer's dictation and voice-note buttons and the record
 * controls of the live session and the explain-back are hidden. Only the call provider writes it.
 */
let callHolds = false;
const holdListeners = new Set<() => void>();
const startingListeners = new Set<() => void>();

export function setCallHoldsMic(on: boolean): void {
  if (callHolds === on) return;
  callHolds = on;
  holdListeners.forEach((l) => l());
}

export function callHoldsMic(): boolean {
  return callHolds;
}

/** For useSyncExternalStore: called whenever the flag changes. */
export function subscribeCallHoldsMic(listener: () => void): () => void {
  holdListeners.add(listener);
  return () => holdListeners.delete(listener);
}

/** A call is about to open the microphone: every in-tab recorder (dictation, a voice note) stops first. */
export function announceCallStarting(): void {
  startingListeners.forEach((l) => l());
}

export function onCallStarting(listener: () => void): () => void {
  startingListeners.add(listener);
  return () => startingListeners.delete(listener);
}

/** Test seam: forget every track. Never called by product code. */
export function resetMicOwnerForTests(): void {
  handedOut.clear();
  opening = null;
  callHolds = false;
  switching = null;
  switchListeners.clear();
  followListeners.clear();
  holdListeners.clear();
  startingListeners.clear();
}
