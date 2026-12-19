import { describe, expect, it } from 'vitest';
import * as loop from '../face-loop';
import { DRAWN, MOVEMENTS, TONGUE, type Blend } from '../movements';
import { PATCH_NAMES } from '../patches';
import * as personal from '../personal';
import * as points from '../point-signals';
import * as pose from '../pose';
import * as signal from '../signal';
import { rotX } from '../test-rotations';
import { learnSetup, play, type FaceCode, type SetupName, type TakeFrame, type TakeReadings } from './replay';
import { AT_REST, cameraRate, halfWay, scoreTake, type PromptScore } from './score';
import type { Mark } from './take-file';
import { TAKES, lengthMs, type TakePrompt } from './take-plan';

const code: FaceCode = { loop, signal, pose, points, personal };
const FULL = TAKES.find((t) => t.id === 'take-1')?.prompts ?? [];
/** The resting face and the named prompts only: long takes are slow to play. */
const only = (...ids: string[]) => FULL.filter((p) => p.id === 'rest' || ids.includes(p.id));

function marksFor(prompts: TakePrompt[]): Mark[] {
  let t = 0;
  return prompts.map((p) => {
    const mark = { id: p.id, read: t, from: t + p.readMs, to: t + p.readMs + p.holdMs };
    t = mark.to;
    return mark;
  });
}

/** What the made-up person's face does during one prompt, `ms` after its start. Null: not in the picture. */
type Acting = (p: TakePrompt, ms: number) => { scores?: Blend; nod?: number } | null;

const PEAK = 0.5;
const LATE_MS = 400;
/** Does everything asked, a moment after the beep, and nothing else. */
const obedient: Acting = (p, ms) => {
  // Still talking while leaving, so there is something to come to rest.
  if (p.kind === 'away') return ms < 500 ? { scores: { jawOpen: PEAK } } : null;
  if (p.kind === 'talk') return { scores: { jawOpen: 0.25 + 0.25 * Math.sin((ms / 1000) * 2 * Math.PI * 5) } };
  if (p.kind === 'blinks') return { scores: ms % 1000 > 400 && ms % 1000 < 570 ? { eyeBlinkLeft: 0.9, eyeBlinkRight: 0.9 } : {} };
  if (p.kind === 'head') return { nod: 15 * Math.sin((ms / 1000) * Math.PI) };
  if (ms < LATE_MS) return { scores: {} };
  // Nobody's tongue comes out of a closed mouth.
  const all = p.asks.some((n) => n === TONGUE) ? [...p.asks, 'jawOpen'] : p.asks;
  return { scores: Object.fromEntries(all.map((n) => [n, PEAK])) };
};

/** The picture around the mouth changes with the tongue; the reader has no score for it. */
const pictureOf = (scores: Blend | undefined, i: number) => PATCH_NAMES.map((n, j) => {
  if (n === 'size') return 100;
  const out = scores?.[TONGUE] && /^(lips|mouth)\.[hv]/.test(n) ? 1 : 0;
  return 0.5 + out + 0.004 * Math.sin(i * 1.3 + j);
});

function act(prompts: TakePrompt[], acting: Acting, fps = 30): TakeReadings {
  const marks = marksFor(prompts);
  const end = marks[marks.length - 1]?.to ?? 0;
  const frames: TakeFrame[] = [];
  for (let i = 0; (i * 1000) / fps <= end; i++) {
    const t = (i * 1000) / fps;
    const k = marks.findIndex((m) => t >= m.from && t <= m.to);
    const prompt = prompts[k], mark = marks[k];
    const now = prompt && mark ? acting(prompt, t - mark.from) : {};
    frames.push({
      t, points: null,
      // A little noise that repeats, so the resting face has some.
      scores: now && MOVEMENTS.map((n, j) => Math.max(0, (now.scores?.[n] ?? 0) + 0.02 + 0.004 * Math.sin(i * 1.7 + j))),
      patches: now && pictureOf(now.scores, i),
      matrix: now && Array.from(rotX(now.nod ?? 0)),
    });
  }
  return { key: 'made-up', width: 640, height: 480, names: MOVEMENTS, frames };
}

function score(acting: Acting, o: { prompts?: TakePrompt[]; setup?: SetupName; fps?: number; maxReadings?: number } = {}) {
  const prompts = o.prompts ?? FULL;
  const marks = marksFor(prompts);
  const taught = learnSetup(act(prompts, obedient), marks, prompts, code, o.setup ?? 'biggest');
  return scoreTake(prompts, marks, play(act(prompts, acting, o.fps), code, taught, o.maxReadings));
}
const find = <K extends PromptScore['kind']>(scores: PromptScore[], id: string, kind: K) => {
  const s = scores.find((x) => x.id === id);
  if (s?.kind !== kind) throw new Error(`${id} has no ${kind} score`);
  return s as Extract<PromptScore, { kind: K }>;
};
/** The obedient person, except during one prompt. */
const but = (id: string, other: Acting): Acting => (p, ms) => (p.id === id ? other(p, ms) : obedient(p, ms));
const holds = (scores: PromptScore[]) => scores.flatMap((s) => (s.kind === 'hold' ? [s] : []));

describe('a person who does what is asked', () => {
  const scores = score(obedient);

  it('has nothing missed, nothing on the wrong side and nothing false', () => {
    expect(holds(scores).length).toBeGreaterThan(14);
    for (const s of holds(scores)) {
      for (const a of s.asks) expect([s.id, a.name, a.missed, a.wrongSide]).toEqual([s.id, a.name, false, false]);
      expect(s.falseMost?.rise ?? 0).toBeLessThan(0.05);
      expect(s.unseen).toBe(0);
    }
  });

  it('shows learned movements full and others at their own size', () => {
    expect(find(scores, 'browsDown', 'hold').asks[0]?.peak).toBeCloseTo(1, 1);
    expect(find(scores, 'cheekLeft', 'hold').asks[0]?.peak).toBeLessThan(1);
    expect(find(scores, 'cheekLeft', 'hold').asks[0]?.peak).toBeGreaterThan(0.4);
  });

  it('the same recording gives the same scores again', () => {
    const prompts = only('browsDown', 'noseBrowsDown', 'fastWords');
    expect(score(obedient, { prompts })).toEqual(score(obedient, { prompts }));
  });

  it('counts the blinks, seen and drawn', () => {
    expect(find(scores, 'blinks', 'blinks')).toMatchObject({ seen: 5, drawn: 5 });
  });

  it('leaving the picture: empty for about 5 s, at rest soon after, and reported as nobody in view', () => {
    const away = find(scores, 'away', 'away');
    expect(away.emptyMs).toBeGreaterThan(4300);
    expect(away.restAfterMs).toBeGreaterThan(600);
    expect(away.restAfterMs).toBeLessThan(1500);
    expect(away.saidNobody).toBe(true);
  });

  it('counts as away until the face is read again, also between the last empty reading and that one', () => {
    // 0.7 s of empty readings: "nobody in view" comes with the last of them, on a picture drawn a hair later.
    const brief: Acting = (p, ms) => (p.kind === 'away' ? (ms >= 1000 && ms <= 1701 ? null : {}) : obedient(p, ms));
    const away = find(score(brief, { prompts: only('away', 'back') }), 'away', 'away');
    expect(away.emptyMs).toBeLessThan(720);
    expect(away.saidNobody).toBe(true);
  });

  it('one lost reading after coming back does not count as still being away', () => {
    const lost: Acting = (p, ms) => (p.kind === 'back' && ms > 3000 && ms < 3040 ? null : obedient(p, ms));
    const away = find(score(lost, { prompts: only('away', 'back') }), 'away', 'away');
    expect(away.emptyMs).toBeGreaterThan(4300);
    expect(away.emptyMs).toBeLessThan(5100);
  });

  it('an avatar that keeps the last expression is found out; leaving with a blank face is not called a pass', () => {
    const prompts = only('away', 'back');
    const frozen: FaceCode = { ...code, loop: { ...loop, advanceFrame: (ctx, dt, now) => { ctx.lastFaceMs = now; loop.advanceFrame(ctx, dt, now); } } };
    const at = (c: FaceCode, acting: Acting) => find(scoreTake(prompts, marksFor(prompts), play(act(prompts, acting), c, { profile: signal.EMPTY_PROFILE, restTurn: pose.NO_TURN })), 'away', 'away');
    expect(at(frozen, obedient)).toMatchObject({ restAfterMs: null });
    expect(at(frozen, obedient).leftWith).toBeGreaterThan(0.4);
    expect(at(code, (p, ms) => (p.kind === 'away' ? null : obedient(p, ms))).leftWith).toBeLessThanOrEqual(AT_REST);
  });

  it('a resting brow that does not move is not blamed on the nod', () => {
    const prompts = only('nod'), take = act(prompts, obedient), brow = MOVEMENTS.indexOf('browInnerUp');
    for (const f of take.frames) if (f.scores) f.scores[brow] = 0.3;
    const empty = { profile: signal.EMPTY_PROFILE, restTurn: pose.NO_TURN };
    // The page now takes such a brow for the resting face; an earlier version, without that, still draws it.
    const earlier: FaceCode = { ...code, loop: { ...loop, createCtx: () => {
      const ctx: Partial<loop.LoopCtx> = loop.createCtx();
      delete ctx.followScores;
      return ctx as loop.LoopCtx;
    } } };
    expect(play(take, code, empty).frames.slice(-100)[0]?.drawn.browInnerUp).toBeLessThan(0.01);
    const played = play(take, earlier, empty);
    expect(played.frames[played.frames.length - 100]?.drawn.browInnerUp).toBeGreaterThan(0.2);
    expect(find(scoreTake(prompts, marksFor(prompts), played), 'nod', 'head').brow?.rise ?? 1).toBeLessThan(0.05);
  });

  it('reports the angle a nod reached, and no false brow movement with a still face', () => {
    const nod = find(scores, 'nod', 'head');
    expect(nod.angle.pitch).toBeGreaterThan(13);
    expect(nod.angle.yaw).toBeLessThan(1);
    expect(nod.brow?.rise ?? 1).toBeLessThan(0.05);
  });
});

describe('planted mistakes', () => {
  it('a movement that is not made, or not seen, is reported as missed and only that one', () => {
    const scores = score(but('browsDown', () => ({})), { prompts: only('browsDown', 'nose', 'closedLeft', 'widestSmile') });
    expect(find(scores, 'browsDown', 'hold').asks.map((a) => [a.name, a.missed, a.delayMs])).toEqual([
      ['browDownLeft', true, null], ['browDownRight', true, null],
    ]);
    expect(holds(scores).filter((s) => s.id !== 'browsDown').flatMap((s) => s.asks).some((a) => a.missed)).toBe(false);
  });

  it('a face out of view is missed too, and says it was not seen', () => {
    const s = find(score(but('browsDown', () => null), { prompts: only('browsDown') }), 'browsDown', 'hold');
    expect(s.unseen).toBe(1);
    expect(s.asks.every((a) => a.missed)).toBe(true);
  });

  it('the other eye moving instead is the wrong side', () => {
    const s = find(score(but('squeezeLeft', () => ({ scores: { eyeSquintRight: PEAK } })), { prompts: only('squeezeLeft', 'squeezeRight') }), 'squeezeLeft', 'hold');
    expect(s.asks[0]).toMatchObject({ name: 'eyeSquintLeft', missed: true, wrongSide: true });
  });

  it('both eyes moving for one is the wrong side as well, a third of it is not', () => {
    const both = (share: number) => find(score(but('closedRight', (_, ms) => (
      ms < LATE_MS ? {} : { scores: { eyeBlinkRight: 0.6, eyeBlinkLeft: 0.6 * share } })), { prompts: only('closedRight') }), 'closedRight', 'hold').asks[0];
    expect(both(1)).toMatchObject({ missed: false, wrongSide: true });
    expect(both(0.33)).toMatchObject({ missed: false, wrongSide: false });
  });

  it('sides swapped inside the drawing code are caught on every one-sided prompt', () => {
    const prompts = only('cheekLeft', 'squeezeLeft', 'squeezeRight', 'closedLeft', 'closedRight');
    const marks = marksFor(prompts);
    const other = (n: string) => n.replace(/Left$|Right$/, (m) => (m === 'Left' ? 'Right' : 'Left'));
    const swapped: FaceCode = { ...code, loop: { ...loop, detectIfDue: (ctx, video, now) => {
      const failure = loop.detectIfDue(ctx, video, now);
      ctx.target = { ...ctx.target, amounts: Object.fromEntries(Object.entries(ctx.target.amounts).map(([n, v]) => [other(n), v])) };
      return failure;
    } } };
    const played = play(act(prompts, obedient), swapped, learnSetup(act(prompts, obedient), marks, prompts, code, 'biggest'));
    const sided = holds(scoreTake(prompts, marks, played));
    expect(sided).toHaveLength(5);
    for (const s of sided) expect(s.asks[0]).toMatchObject({ missed: true, wrongSide: true });
  });

  it('a movement nobody asked for is named as false; one that naturally comes along is not', () => {
    const prompts = only('smile', 'squeezeLeft', 'widestSmile');
    const squinting = score(but('smile', () => ({ scores: { mouthSmileLeft: PEAK, mouthSmileRight: PEAK, eyeSquintLeft: 0.4 } })), { prompts });
    expect(find(squinting, 'smile', 'hold').falseMost).toMatchObject({ name: 'eyeSquintLeft' });
    expect(find(squinting, 'smile', 'hold').falseMost?.rise).toBeGreaterThan(0.5);
    const widest = score(but('widestSmile', () => ({ scores: { mouthSmileLeft: PEAK, mouthSmileRight: PEAK, eyeSquintLeft: 0.4 } })), { prompts });
    expect(find(widest, 'widestSmile', 'hold').falseMost?.rise ?? 0).toBeLessThan(0.05);
  });

  it('brows that seem to rise on a nod are reported with the head movement', () => {
    const scores = score(but('nod', (p, ms) => ({ ...obedient(p, ms), scores: { browOuterUpLeft: ms > 1000 && ms < 3000 ? 0.39 : 0 } })), { setup: 'rest', prompts: only('nod') });
    expect(find(scores, 'nod', 'head').brow).toMatchObject({ name: 'browOuterUpLeft' });
    expect(find(scores, 'nod', 'head').brow?.rise).toBeGreaterThan(0.35);
  });
});

describe('speed', () => {
  it('fewer readings a second keep less of fast talking and come later', () => {
    const prompts = only('fastWords');
    const fast = find(score(obedient, { prompts }), 'fastWords', 'talk');
    const slow = find(score(obedient, { prompts, maxReadings: 8 }), 'fastWords', 'talk');
    expect(fast.jaw).toBeGreaterThan(0.7);
    // Under one drawn frame counts as 0: that is as fine as this measure gets.
    expect(fast.delayMs).toBeLessThan(40);
    expect(slow.jaw ?? 1).toBeLessThan((fast.jaw ?? 0) - 0.1);
    expect(slow.delayMs).toBeGreaterThan(fast.delayMs ?? 0);
  });

  it.each([[25, 250], [30, 300], [12, 120]])('a limit of %i readings a second takes that many', (rate, expected) => {
    const reads = { count: 0 };
    const counting: FaceCode = { ...code, loop: { ...loop, detectIfDue: (...a) => { reads.count += 1; return loop.detectIfDue(...a); } } };
    const tenSeconds = Array.from({ length: 300 }, (_, i): TakeFrame => ({ t: (i * 1000) / 30, scores: [0.2], points: null, matrix: null }));
    play({ key: 'x', width: 640, height: 480, names: ['jawOpen'], frames: tenSeconds }, counting, { profile: signal.EMPTY_PROFILE, restTurn: pose.NO_TURN }, rate);
    // The full-speed run it is judged against reads all 300.
    expect(reads.count - 300).toBeGreaterThanOrEqual(expected * 0.97);
    expect(reads.count - 300).toBeLessThanOrEqual(expected * 1.03);
  });

  it('a lazy glide is seen as less kept and more delay, though the personal range is wide', () => {
    const prompts = only('browsDown', 'noseBrowsDown', 'browsUpMouthWide', 'fastWords');
    const marks = marksFor(prompts);
    const setup = learnSetup(act(prompts, obedient), marks, prompts, code, 'biggest');
    const lazy: FaceCode = { ...code, loop: { ...loop, advanceFrame: (ctx, dt, now) => loop.advanceFrame(ctx, dt / 8, now) } };
    const at = (c: FaceCode) => scoreTake(prompts, marks, play(act(prompts, obedient), c, setup));
    expect(find(at(lazy), 'fastWords', 'talk').jaw ?? 1).toBeLessThan(0.5);
    expect(find(at(lazy), 'fastWords', 'talk').delayMs).toBeGreaterThan(find(at(code), 'fastWords', 'talk').delayMs ?? 0);
    const delay = (c: FaceCode) => find(at(c), 'browsDown', 'hold').asks[0]?.delayMs ?? 0;
    expect(delay(code)).toBeLessThan(60);
    expect(delay(lazy)).toBeGreaterThan(90);
  });
});

describe('setups', () => {
  it('without a setup the same movement draws at its raw size, with the biggest movements full', () => {
    const peak = (setup: SetupName) => find(score(obedient, { setup, prompts: only('browsDown', 'noseBrowsDown') }), 'browsDown', 'hold').asks[0]?.peak ?? 0;
    expect(peak('none')).toBeGreaterThan(0.45);
    expect(peak('none')).toBeLessThan(0.6);
    expect(peak('biggest')).toBeGreaterThan(0.95);
  });

  it('tips have no pause before them: they are compared with the resting face', () => {
    const pull = TAKES.find((t) => t.id === 'pull-faces')?.prompts ?? [];
    for (const s of holds(score(obedient, { prompts: pull }))) for (const a of s.asks) expect([a.name, a.missed]).toEqual([a.name, false]);
  });

  it('a tip that is begun during the one before it still counts as shown', () => {
    const pull = TAKES.find((t) => t.id === 'pull-faces')?.prompts ?? [];
    const early: Acting = (p, ms) => (p.id === 'browsDown' && ms > 1200
      ? { scores: { browDownLeft: PEAK, browDownRight: PEAK, noseSneerLeft: PEAK, noseSneerRight: PEAK } } : obedient(p, ms));
    expect(find(score(early, { prompts: pull }), 'nose', 'hold').asks.map((x) => x.missed)).toEqual([false, false]);
  });
});

describe('halfWay', () => {
  const line = (v: number[]) => v.map((x, i) => ({ t: i * 20, v: x }));
  it('skips a spike and finds the rise that stays', () => {
    expect(halfWay(line([0, 0, 1, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1]), 0, 1)).toBe(120);
  });
  it('is null when the movement was there from the start or never came', () => {
    expect(halfWay(line([1, 1, 1]), 0, 1)).toBeNull();
    expect(halfWay(line([0, 0, 0]), 0, 1)).toBeNull();
  });
});

describe('cameraRate', () => {
  it('a steady 30 and a camera that drops to 15 for a while', () => {
    const steady = Array.from({ length: 151 }, (_, i) => (i * 1000) / 30);
    expect(cameraRate(steady).perSecond).toBeCloseTo(30, 6);
    expect(cameraRate(steady).worstSecond).toBeGreaterThanOrEqual(29);
    const dropped = steady.filter((t, i) => t < 2000 || t > 3500 || i % 2 === 0);
    expect(cameraRate(dropped).worstSecond).toBeLessThanOrEqual(16);
    expect(cameraRate(dropped).longestGapMs).toBeGreaterThan(60);
  });
});

describe('the plan', () => {
  it('has the lengths the spec promises', () => {
    expect(TAKES.map((t) => [t.id, lengthMs(t) / 1000])).toEqual([
      ['pull-faces', 27], ['take-1', 172], ['take-2', 172], ['no-glasses', 49], ['dim-light', 49],
    ]);
  });

  it('names only real movements, and never lists the other side of a one-sided prompt as natural', () => {
    for (const p of TAKES.flatMap((t) => t.prompts)) {
      for (const n of [...p.asks, ...p.along, ...p.teaches]) expect(DRAWN).toContain(n);
      const wrong = p.side === 'left' ? 'Right' : 'Left';
      if (p.side) expect([...p.asks, ...p.along, ...p.teaches].filter((n) => n.endsWith(wrong))).toEqual([]);
      expect(p.along.filter((n) => p.asks.includes(n))).toEqual([]);
    }
  });

  it('every prompt of a take has its own id, so a mark finds its prompt', () => {
    for (const t of TAKES) expect(new Set(t.prompts.map((p) => p.id)).size).toBe(t.prompts.length);
  });
});
