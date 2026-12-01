/**
 * @file listening-bell.ts
 * @description P1725 Solution 6: full synthesized bell sound for the Listening Game ring,
 * reusing the projector's D5 church/hand-bell partials (host-screen-parts.tsx).
 * Plays in full (~2.6–4.5s natural decay, never cut off at 1.3s) through the pair's own speakers.
 */

const BELL_BASE_HZ = 587; // D5 — carries over talk without being shrill
/** [ratio to prime, level, seconds to fade] — matches host-screen-parts.tsx BELL_PARTIALS. */
const BELL_PARTIALS: readonly [number, number, number][] = [
  [0.5, 0.1, 4.5],
  [1, 0.28, 3.6],
  [1.183, 0.12, 2.6],
  [1.506, 0.08, 2.2],
  [2, 0.12, 1.9],
  [2.514, 0.06, 1.3],
  [3.011, 0.04, 0.9],
  [4.166, 0.03, 0.6],
];

/** Audible ring duration exposed for tests / UI highlight syncing (~2.2s body, full decay 4.5s). */
export const LISTENING_BELL_DURATION_MS = 2200;

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const webkit = 'webkitAudioContext' in window ? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
  const Ctor = window.AudioContext ?? webkit;
  if (!Ctor) return null;
  try {
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

/** Unlock the AudioContext on a user gesture (Join / Accept / Ring) so incoming rings play reliably. */
export function primeListeningBell(): void {
  getAudioContext();
}

/** Play one full, soft bell strike (returns true if scheduled on WebAudio). */
export function playListeningBell(): boolean {
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    const master = ctx.createGain();
    master.gain.value = 0.55;
    const limiter = ctx.createDynamicsCompressor();
    master.connect(limiter).connect(ctx.destination);

    const at = ctx.currentTime + 0.02;
    let longestFade = 0;

    for (const [ratio, level, fade] of BELL_PARTIALS) {
      if (fade > longestFade) longestFade = fade;
      for (const detune of [-0.8, 0.8]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = BELL_BASE_HZ * ratio + detune;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(level / 2, at + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + fade);
        osc.connect(gain).connect(master);
        osc.start(at);
        osc.stop(at + fade + 0.05);
      }
    }

    // Short metallic strike transient (30ms bandpass noise)
    const noiseLen = Math.max(1, Math.floor(ctx.sampleRate * 0.03));
    const noise = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let j = 0; j < data.length; j++) {
      data[j] = (Math.random() * 2 - 1) * (1 - j / data.length);
    }
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = BELL_BASE_HZ * 4;
    const hit = ctx.createGain();
    hit.gain.value = 0.22;
    src.connect(band).connect(hit).connect(master);
    src.start(at);

    // Cleanly disconnect the per-strike master/limiter graph after the full bell decay finishes.
    window.setTimeout(() => {
      try {
        master.disconnect();
        limiter.disconnect();
      } catch {
        // ignore if context closed
      }
    }, Math.ceil((longestFade + 0.2) * 1000));

    return true;
  } catch {
    return false;
  }
}
