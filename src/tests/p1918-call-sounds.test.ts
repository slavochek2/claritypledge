/**
 * P1918 D5: the call's sounds as the spec's UI Contract gives them, and how loud they are.
 * The sounds are rendered here by arithmetic from `CALL_SOUNDS` (no audio device): each note is a sine with two overtones,
 * each part rising to its level in 12 ms and falling along an exponential curve to 0.0001 at its end. Today's tones (flat
 * beeps, before this change) are rendered the same way, so "louder than today's" is measured, not asserted.
 */
import { describe, expect, it } from 'vitest';
import { ATTACK_S, CALL_SOUNDS, PARTIALS, RING_PERIOD_MS, SILENCE, type Note } from '@/lib/calls/call-sound-notes';

const RATE = 16000;

/** A-weighting as a gain at a frequency: what the ear hears of it. */
function heard(f: number): number {
  const f2 = f * f;
  const r = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return r * 10 ** (2 / 20);
}

interface Part { freq: number; at: number; dur: number; level: number; flat: boolean }

function partsOf(notes: Note[]): Part[] {
  return notes.flatMap((n) => PARTIALS.map((p) => ({ freq: n.freq * p.times, at: n.at, dur: n.dur * p.length, level: n.level * p.level, flat: false })));
}

/** Today's beeps, before P1918: a flat level with short linear ends. */
const flatBeep = (freqs: number[], at: number, dur: number, level: number): Part[] => freqs.map((freq) => ({ freq, at, dur, level, flat: true }));

function envelope(p: Part, t: number): number {
  if (t < 0 || t > p.dur) return 0;
  if (p.flat) return t < p.dur - 0.03 ? p.level * Math.min(1, t / 0.02) : p.level * Math.max(0, (p.dur - t) / 0.03);
  if (t < ATTACK_S) return SILENCE * (p.level / SILENCE) ** (t / ATTACK_S);
  return p.level * (SILENCE / p.level) ** ((t - ATTACK_S) / (p.dur - ATTACK_S));
}

function render(parts: Part[], seconds: number, weighted: boolean): Float64Array {
  const out = new Float64Array(Math.ceil(seconds * RATE));
  for (const p of parts) {
    const w = weighted ? heard(p.freq) : 1;
    const from = Math.floor(p.at * RATE);
    const to = Math.min(out.length, Math.ceil((p.at + p.dur) * RATE));
    for (let i = from; i < to; i++) {
      const t = i / RATE - p.at;
      out[i] += w * envelope(p, t) * Math.sin(2 * Math.PI * p.freq * t);
    }
  }
  return out;
}

const peak = (parts: Part[], seconds: number) => render(parts, seconds, false).reduce((m, x) => Math.max(m, Math.abs(x)), 0);

/** The loudest eighth of a second, in dB, as the ear hears it. */
function loudest(parts: Part[], seconds: number): number {
  const w = render(parts, seconds, true);
  const win = Math.floor(0.125 * RATE);
  let best = 0;
  for (let i = 0; i + win <= w.length; i += win / 4) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += w[j] * w[j];
    best = Math.max(best, Math.sqrt(sum / win));
  }
  return 20 * Math.log10(best);
}

const TODAY = {
  ring: [...flatBeep([660, 880], 0, 0.18, 0.12), ...flatBeep([740, 990], 0.25, 0.18, 0.12), ...flatBeep([660, 880], 0.55, 0.18, 0.12), ...flatBeep([740, 990], 0.8, 0.18, 0.12)],
  ringback: flatBeep([425], 0, 1, 0.08),
};

const ring = partsOf(CALL_SOUNDS.ring.notes);
const ringback = partsOf(CALL_SOUNDS.ringback.notes);
const connected = partsOf(CALL_SOUNDS.connected.notes);
const ended = partsOf(CALL_SOUNDS.ended.notes);

describe('P1918 the sounds are the UI Contract\'s', () => {
  it('a note is a sine with two overtones that fade faster', () => {
    expect(PARTIALS).toEqual([{ times: 1, level: 1, length: 1 }, { times: 2, level: 0.28, length: 0.5 }, { times: 3, level: 0.08, length: 0.3 }]);
    expect(ATTACK_S).toBe(0.012);
    expect(SILENCE).toBe(0.0001);
  });
  it('ring: C5 E5 G5 C6, 0.14 s apart, 0.55 s each, level 0.5, twice 0.95 s apart, every 2.8 s', () => {
    const chord = [523.25, 659.25, 783.99, 1046.5];
    const want = [0, 0.95].flatMap((from) => chord.map((freq, i) => ({ at: from + i * 0.14, dur: 0.55, freq, level: 0.5 })));
    expect(CALL_SOUNDS.ring.notes.map((n) => ({ ...n, at: Number(n.at.toFixed(4)) }))).toEqual(want.map((n) => ({ ...n, at: Number(n.at.toFixed(4)) })));
    expect(CALL_SOUNDS.ring.period).toBe(2.8);
  });
  it('ringback: A4 at 0.22 with C sharp 5 at 0.12 for 0.9 s, twice 1.1 s apart, every 3.6 s', () => {
    expect(CALL_SOUNDS.ringback.notes).toEqual([0, 1.1].flatMap((at) => [{ at, dur: 0.9, freq: 440, level: 0.22 }, { at, dur: 0.9, freq: 554.37, level: 0.12 }]));
    expect(CALL_SOUNDS.ringback.period).toBe(3.6);
  });
  it('connected: E5 for 0.25 s, then 0.13 s later B5 for 0.5 s, level 0.26', () => {
    expect(CALL_SOUNDS.connected.notes).toEqual([{ at: 0, dur: 0.25, freq: 659.25, level: 0.26 }, { at: 0.13, dur: 0.5, freq: 987.77, level: 0.26 }]);
  });
  it('ended: E5 for 0.3 s, then 0.2 s later B4 for 0.55 s, level 0.26', () => {
    expect(CALL_SOUNDS.ended.notes).toEqual([{ at: 0, dur: 0.3, freq: 659.25, level: 0.26 }, { at: 0.2, dur: 0.55, freq: 493.88, level: 0.26 }]);
  });
  it('the vibration repeats with the ring', () => {
    expect(RING_PERIOD_MS).toBe(2800);
  });
});

describe('P1918 how loud they are', () => {
  const ringPeak = peak(ring, 2.8);
  const ringbackPeak = peak(ringback, 3.6);
  it('no sound alone comes near full level: the ring at most 0.6, the ringback 0.36, a short sound 0.3', () => {
    expect(ringPeak).toBeLessThanOrEqual(0.6);
    expect(ringbackPeak).toBeLessThanOrEqual(0.36);
    expect(peak(connected, 1)).toBeLessThanOrEqual(0.3);
    expect(peak(ended, 1)).toBeLessThanOrEqual(0.3);
  });
  it('the ring with the ringback, or with a short sound, stays under full level', () => {
    expect(ringPeak + ringbackPeak).toBeLessThan(1);
    expect(ringPeak + Math.max(peak(connected, 1), peak(ended, 1))).toBeLessThan(1);
  });
  it('the ring\'s loudest eighth of a second is at least 4 dB above today\'s, the ringback\'s at least 6 dB', () => {
    expect(loudest(ring, 2.8) - loudest(TODAY.ring, 2.6)).toBeGreaterThanOrEqual(4);
    expect(loudest(ringback, 3.6) - loudest(TODAY.ringback, 5)).toBeGreaterThanOrEqual(6);
  });
  it('the measure can fail: the new ring at half its level is not 4 dB above today\'s, and a ring at full level passes the ceiling', () => {
    const half = partsOf(CALL_SOUNDS.ring.notes.map((n) => ({ ...n, level: n.level / 2 })));
    expect(loudest(half, 2.8) - loudest(TODAY.ring, 2.6)).toBeLessThan(4);
    expect(peak(partsOf(CALL_SOUNDS.ring.notes.map((n) => ({ ...n, level: 1 }))), 2.8)).toBeGreaterThan(0.6);
  });
});
