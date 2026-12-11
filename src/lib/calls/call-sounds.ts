/**
 * @file call-sounds.ts
 * @description P1711 D27: the call's three sounds, made in the browser with Web Audio (no files, no licences).
 * - ringtone: the person called, while the incoming card or screen shows;
 * - ringback: the caller, from "Ringing…" until ringing ends;
 * - end tone: once, when a connected call ends.
 *
 * Every beep is scheduled on the audio clock up front (ringing never outlasts the server's 45 s deadline, so 60 s is
 * scheduled), not on page timers, so a hidden tab does not stall them. A browser that holds back sound until the person
 * has pressed something simply plays nothing; the other signals still show.
 */

type Ctx = AudioContext;

let shared: Ctx | null = null;

function context(): Ctx | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    shared ??= new Ctor();
    if (shared.state === 'suspended') void shared.resume().catch(() => undefined);
    return shared;
  } catch {
    return null;
  }
}

interface Beep {
  /** Seconds from the pattern's start. */
  at: number;
  dur: number;
  freqs: number[];
}

/** One period of a pattern and its length in seconds. */
interface Pattern {
  beeps: Beep[];
  period: number;
  gain: number;
}

const PATTERNS = {
  // Two short rising chirps, then a pause: an incoming ring, distinct from the caller's tone.
  ring: {
    beeps: [
      { at: 0, dur: 0.18, freqs: [660, 880] },
      { at: 0.25, dur: 0.18, freqs: [740, 990] },
      { at: 0.55, dur: 0.18, freqs: [660, 880] },
      { at: 0.8, dur: 0.18, freqs: [740, 990] },
    ],
    period: 2.6,
    gain: 0.12,
  },
  // The European ringback: 425 Hz, one second on, four off.
  ringback: { beeps: [{ at: 0, dur: 1, freqs: [425] }], period: 5, gain: 0.08 },
} satisfies Record<string, Pattern>;

const SCHEDULE_S = 60;

function schedule(ctx: Ctx, out: AudioNode, beep: Beep, start: number, gain: number, stops: OscillatorNode[]): void {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.02);
  g.gain.setValueAtTime(gain, start + beep.dur - 0.03);
  g.gain.linearRampToValueAtTime(0, start + beep.dur);
  g.connect(out);
  for (const f of beep.freqs) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f;
    osc.connect(g);
    osc.start(start);
    osc.stop(start + beep.dur);
    stops.push(osc);
  }
}

/** Starts a repeating tone; returns the call that stops it (safe to call more than once). */
export function startTone(kind: keyof typeof PATTERNS): () => void {
  const ctx = context();
  if (!ctx) return () => undefined;
  const p: Pattern = PATTERNS[kind];
  const master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  const oscs: OscillatorNode[] = [];
  const t0 = ctx.currentTime + 0.05;
  for (let base = 0; base < SCHEDULE_S; base += p.period) {
    for (const b of p.beeps) schedule(ctx, master, b, t0 + base + b.at, p.gain, oscs);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    for (const o of oscs) {
      try {
        o.stop();
      } catch {
        // already stopped or never started
      }
    }
    try {
      master.disconnect();
    } catch {
      // already disconnected
    }
  };
}

/** The end tone: three short falling beeps, once. */
export function playEndTone(): void {
  const ctx = context();
  if (!ctx) return;
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const t0 = ctx.currentTime + 0.02;
  const oscs: OscillatorNode[] = [];
  [520, 440, 370].forEach((f, i) => schedule(ctx, out, { at: 0, dur: 0.16, freqs: [f] }, t0 + i * 0.22, 0.1, oscs));
}

/** P1825: the host's knock chime, once per "wants to join" popup: two soft rising beeps. Any failure is swallowed. */
export function playKnockTone(): void {
  try {
    const ctx = context();
    if (!ctx) return;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.02;
    const oscs: OscillatorNode[] = [];
    [784, 988].forEach((f, i) => schedule(ctx, out, { at: 0, dur: 0.14, freqs: [f] }, t0 + i * 0.18, 0.07, oscs));
  } catch {
    // a chime the browser refuses is ignored
  }
}

/** Unlocks the audio clock from a press, so a later ring can sound (browsers hold sound until a press on the page). */
export function primeCallSound(): void {
  context();
}
