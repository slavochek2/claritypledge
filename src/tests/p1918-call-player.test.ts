/**
 * P1918 D5: the player itself (call-sounds.ts), on a recording stand-in for the browser's audio clock. p1918-call-sounds
 * measures the notes' numbers; this file checks that the player schedules exactly those numbers: every part's frequency, its
 * start and end, its rise and fall, that each part is heard (a path to the speakers), and that a ring stops at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATTACK_S, CALL_SOUNDS, PARTIALS, SILENCE, type Note } from '@/lib/calls/call-sound-notes';

interface Step { kind: 'set' | 'linear' | 'exponential'; value: number; at: number }

class FakeNode {
  to: FakeNode[] = [];
  connect(next: FakeNode) { this.to.push(next); return next; }
  disconnect() { this.to = []; }
}
class FakeGain extends FakeNode {
  steps: Step[] = [];
  gain = {
    value: 1,
    setValueAtTime: (value: number, at: number) => { this.steps.push({ kind: 'set', value, at }); },
    linearRampToValueAtTime: (value: number, at: number) => { this.steps.push({ kind: 'linear', value, at }); },
    exponentialRampToValueAtTime: (value: number, at: number) => { this.steps.push({ kind: 'exponential', value, at }); },
  };
}
class FakeOscillator extends FakeNode {
  type = '';
  frequency = { value: 0 };
  start = vi.fn();
  stop = vi.fn();
}
const NOW = 100;
let ctx: FakeContext;
class FakeContext {
  state = 'running';
  currentTime = NOW;
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  constructor() { ctx = this; } // eslint-disable-line @typescript-eslint/no-this-alias -- the test reads what the player made
  createGain() { return new FakeGain(); }
  createOscillator() { const o = new FakeOscillator(); this.oscillators.push(o); return o; }
}

let sounds: typeof import('@/lib/calls/call-sounds');
beforeEach(async () => {
  vi.stubGlobal('AudioContext', FakeContext);
  vi.resetModules(); // the player keeps one audio context for the tab's life
  sounds = await import('@/lib/calls/call-sounds');
});
afterEach(() => vi.unstubAllGlobals());

const round = (n: number) => Number(n.toFixed(4));

/** What the notes ask for, part by part, `lead` seconds after the press. */
const wanted = (notes: Note[], lead: number) => notes.flatMap((n) => PARTIALS.map((p) => {
  const at = NOW + lead + n.at;
  const end = at + n.dur * p.length;
  return {
    freq: round(n.freq * p.times), from: round(at), endsAfterFade: true,
    fade: [
      { kind: 'set', value: SILENCE, at: round(at) },
      { kind: 'exponential', value: round(n.level * p.level), at: round(at + ATTACK_S) },
      { kind: 'exponential', value: SILENCE, at: round(end) },
    ],
  };
}));

/** What the player scheduled, and whether each part reaches the speakers. */
function scheduled(list = ctx.oscillators) {
  return list.map((o) => {
    const gain = o.to[0] as FakeGain;
    return {
      freq: round(o.frequency.value), from: round(o.start.mock.calls[0][0]), endsAfterFade: o.stop.mock.calls[0][0] >= gain.steps[gain.steps.length - 1].at,
      fade: gain.steps.map((s) => ({ kind: s.kind, value: round(s.value), at: round(s.at) })),
    };
  });
}
function heard(node: FakeNode): boolean {
  return node === ctx.destination || node.to.some(heard);
}

describe('P1918 the player schedules the notes as given', () => {
  it.each([
    ['connected', () => sounds.playConnectedTone()],
    ['ended', () => sounds.playEndTone()],
  ] as const)('%s: once, every part at its frequency, time, rise and fall, and heard', (name, play) => {
    play();
    expect(scheduled()).toEqual(wanted(CALL_SOUNDS[name].notes, 0.02));
    expect(ctx.oscillators.every((o) => o.type === 'sine' && heard(o))).toBe(true);
  });

  it.each(['ring', 'ringback'] as const)('%s: the first period as given, then again every period for the whole time a call can ring', (kind) => {
    sounds.startTone(kind);
    const { notes, period } = CALL_SOUNDS[kind];
    const each = notes.length * PARTIALS.length;
    const all = scheduled();
    expect(all.slice(0, each)).toEqual(wanted(notes, 0.05));
    expect(all.slice(each, 2 * each)).toEqual(wanted(notes, 0.05 + period));
    expect(all.length % each).toBe(0);
    expect((all.length / each) * period).toBeGreaterThanOrEqual(45); // the server ends a ring at 45 s
    expect(ctx.oscillators.every(heard)).toBe(true);
  });

  it('a ring stops at once: every note is stopped and nothing reaches the speakers, and stopping twice is harmless', () => {
    const stop = sounds.startTone('ring');
    stop();
    expect(ctx.oscillators.every((o) => o.stop.mock.calls.length === 2 && o.stop.mock.calls[1].length === 0)).toBe(true);
    expect(ctx.oscillators.some(heard)).toBe(false);
    stop();
    expect(ctx.oscillators.every((o) => o.stop.mock.calls.length === 2)).toBe(true);
  });

  it('the knock keeps its own two flat beeps (P1825)', () => {
    sounds.playKnockTone();
    expect(ctx.oscillators.map((o) => [o.frequency.value, round(o.start.mock.calls[0][0])])).toEqual([[784, NOW + 0.02], [988, NOW + 0.2]]);
    expect((ctx.oscillators[0].to[0] as FakeGain).steps.map((s) => s.kind)).toEqual(['set', 'linear', 'set', 'linear']);
    expect(ctx.oscillators.every(heard)).toBe(true);
  });

  it('a browser without Web Audio, or one that refuses it, plays nothing and breaks nothing', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.resetModules();
    const none = await import('@/lib/calls/call-sounds');
    expect(() => { none.playConnectedTone(); none.playEndTone(); none.startTone('ring')(); }).not.toThrow();
    vi.stubGlobal('AudioContext', function Refused() { throw new Error('refused'); });
    vi.resetModules();
    const refused = await import('@/lib/calls/call-sounds');
    expect(() => { refused.playConnectedTone(); refused.playEndTone(); refused.startTone('ringback')(); }).not.toThrow();
  });
});
