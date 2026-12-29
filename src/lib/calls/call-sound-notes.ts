/**
 * @file call-sound-notes.ts
 * @description P1918 D5: what the call's sounds are, as numbers (the spec's UI Contract). `call-sounds.ts` plays them;
 * the tests measure them from here. Kept apart from the player so what repeats with the ring (the phone's vibration)
 * reads the ring's period without loading the audio code.
 */

/** One plucked note. */
export interface Note {
  /** Seconds from the sound's start. */
  at: number;
  /** Its length in seconds: it has faded to silence by then. */
  dur: number;
  freq: number;
  level: number;
}

/** A sound: its notes, and for a repeating one the length of a period in seconds. */
export interface Sound {
  notes: Note[];
  period?: number;
}

/** A note's parts: the multiple of its frequency, the share of its level, the share of its length. */
export const PARTIALS = [
  { times: 1, level: 1, length: 1 },
  { times: 2, level: 0.28, length: 0.5 },
  { times: 3, level: 0.08, length: 0.3 },
] as const;
/** Each part rises to its level in this many seconds, then falls along an exponential curve to SILENCE at its end. */
export const ATTACK_S = 0.012;
export const SILENCE = 0.0001;

const C5 = 523.25;
const E5 = 659.25;
const G5 = 783.99;
const C6 = 1046.5;
const A4 = 440;
const C_SHARP_5 = 554.37;
const B5 = 987.77;
const B4 = 493.88;

/** A rising broken chord. */
const ringNotes = (from: number): Note[] => [C5, E5, G5, C6].map((freq, i) => ({ at: from + i * 0.14, dur: 0.55, freq, level: 0.5 }));
/** Two notes a third apart, struck together. */
const ringbackNotes = (from: number): Note[] => [
  { at: from, dur: 0.9, freq: A4, level: 0.22 },
  { at: from, dur: 0.9, freq: C_SHARP_5, level: 0.12 },
];

const stillThereNotes = (from: number): Note[] => [G5, C5, G5].map((freq, i) => ({ at: from + i * 0.18, dur: 0.45, freq, level: 0.45 }));

export const CALL_SOUNDS = {
  // The person called: the chord twice, every 2.8 s.
  ring: { notes: [...ringNotes(0), ...ringNotes(0.95)], period: 2.8 },
  // The caller: the pair twice, every 3.6 s.
  ringback: { notes: [...ringbackNotes(0), ...ringbackNotes(1.1)], period: 3.6 },
  // A short rising pair.
  connected: { notes: [{ at: 0, dur: 0.25, freq: E5, level: 0.26 }, { at: 0.13, dur: 0.5, freq: B5, level: 0.26 }] },
  // A short falling pair.
  ended: { notes: [{ at: 0, dur: 0.3, freq: E5, level: 0.26 }, { at: 0.2, dur: 0.55, freq: B4, level: 0.26 }] },
  // P1965, "Are you still there?": down and back up, twice over, so it is neither a ring (rising) nor a guest's knock.
  stillThere: { notes: [...stillThereNotes(0), ...stillThereNotes(0.75)] },
} satisfies Record<string, Sound>;

/** The ring's period, for what repeats with it (the phone's vibration). */
export const RING_PERIOD_MS = CALL_SOUNDS.ring.period * 1000;
