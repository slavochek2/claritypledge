/**
 * @file call-sounds.ts
 * @description P1711 D27, P1918 D5: the call's sounds, made in the browser with Web Audio (no files, no licences).
 * - ring: the person called, while the incoming card or screen shows;
 * - ringback: the caller, from "Ringing…" until ringing ends;
 * - connected: once, when a one-to-one call this tab rang or answered connects (use-connected-sound.ts);
 * - ended: once, when a connected call ends;
 * - stillThere: when "Are you still there?" opens and again at 30 seconds left (P1965, alone-signals.ts).
 * P1918: these are plucked notes (a sine with two quieter overtones that fade faster), loud enough to notice on a
 * phone's small speaker. Their numbers are in `call-sound-notes.ts`, which is what the tests measure.
 *
 * Every note is scheduled on the audio clock up front (ringing never outlasts the server's 45 s deadline, so 60 s is
 * scheduled), not on page timers, so a hidden tab does not stall them. A browser that holds back sound until the person
 * has pressed something simply plays nothing; the other signals still show.
 */

import { ATTACK_S, CALL_SOUNDS, PARTIALS, SILENCE, type Note, type Sound } from './call-sound-notes';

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

const SCHEDULE_S = 60;

/** One note on the audio clock: each of its parts is its own sine with its own fade. */
function pluck(ctx: Ctx, out: AudioNode, note: Note, start: number, stops: OscillatorNode[]): void {
  for (const part of PARTIALS) {
    const end = start + note.dur * part.length;
    const g = ctx.createGain();
    g.gain.setValueAtTime(SILENCE, start);
    g.gain.exponentialRampToValueAtTime(note.level * part.level, start + ATTACK_S);
    g.gain.exponentialRampToValueAtTime(SILENCE, end);
    g.connect(out);
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = note.freq * part.times;
    osc.connect(g);
    osc.start(start);
    osc.stop(end + 0.02);
    stops.push(osc);
  }
}

/** Starts a repeating sound; returns the call that stops it (safe to call more than once). */
export function startTone(kind: 'ring' | 'ringback'): () => void {
  const ctx = context();
  if (!ctx) return () => undefined;
  const sound = CALL_SOUNDS[kind];
  const master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  const oscs: OscillatorNode[] = [];
  const t0 = ctx.currentTime + 0.05;
  for (let base = 0; base < SCHEDULE_S; base += sound.period) {
    for (const n of sound.notes) pluck(ctx, master, n, t0 + base + n.at, oscs);
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    silence(oscs, master);
  };
}

/** Stops notes that sound or are still to come (safe to call more than once). */
function silence(oscs: OscillatorNode[], out: AudioNode): void {
  for (const o of oscs) {
    try {
      o.stop();
    } catch {
      // already stopped or never started
    }
  }
  try {
    out.disconnect();
  } catch {
    // already disconnected
  }
}

/** A short sound at each of these many seconds from now, on the audio clock; returns the call that stops what is left of it.
 *  Any failure is swallowed: a sound the browser refuses must never break what called it. */
function playAt(sound: Sound, delays: readonly number[]): () => void {
  try {
    const ctx = context();
    if (!ctx) return () => undefined;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.02;
    const oscs: OscillatorNode[] = [];
    for (const delay of delays) for (const n of sound.notes) pluck(ctx, out, n, t0 + delay + n.at, oscs);
    return () => silence(oscs, out);
  } catch {
    return () => undefined; // no sound
  }
}

const playOnce = (sound: Sound): void => void playAt(sound, [0]);

/** The end sound: a short falling pair, once. */
export function playEndTone(): void {
  playOnce(CALL_SOUNDS.ended);
}

/** P1918: the call connected: a short rising pair, once. */
export function playConnectedTone(): void {
  playOnce(CALL_SOUNDS.connected);
}

/** P1965: "Are you still there?", at each of these many seconds from now. Returns the call that stops what is left of it. */
export function playStillThere(delays: readonly number[]): () => void {
  return playAt(CALL_SOUNDS.stillThere, delays);
}

/** A flat beep of the given frequencies (the knock's own sound). */
function beep(ctx: Ctx, out: AudioNode, freq: number, dur: number, start: number, gain: number): void {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.02);
  g.gain.setValueAtTime(gain, start + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, start + dur);
  g.connect(out);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = freq;
  osc.connect(g);
  osc.start(start);
  osc.stop(start + dur);
}

/** P1825: the host's knock chime, once per "wants to join" popup: two soft rising beeps. Any failure is swallowed. */
export function playKnockTone(): void {
  try {
    const ctx = context();
    if (!ctx) return;
    const out = ctx.createGain();
    out.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.02;
    [784, 988].forEach((f, i) => beep(ctx, out, f, 0.14, t0 + i * 0.18, 0.07));
  } catch {
    // a chime the browser refuses is ignored
  }
}

/** Unlocks the audio clock from a press, so a later ring can sound (browsers hold sound until a press on the page). */
export function primeCallSound(): void {
  context();
}
