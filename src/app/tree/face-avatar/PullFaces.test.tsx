import { useState, type SetStateAction } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Landmarker } from './face-reader';
import { createCtx, detectIfDue, type LoopCtx } from './face-loop';
import { PATCH_NAMES } from './patches';
import { newStranger, personalAmounts } from './personal';
import { NO_TURN } from './pose';
import { PullFaces } from './PullFaces';
import { EMPTY_PROFILE } from './signal';
import { TAKES } from './takes/take-plan';

const PROMPTS = TAKES.find((t) => t.id === 'pull-faces')?.prompts ?? [];
const TICK = 50;

const at = (name: string) => PATCH_NAMES.indexOf(name);
function face(change: Record<string, number> = {}, n = 0): number[] {
  const out = PATCH_NAMES.map((_, i) => 0.5 + 0.01 * Math.sin(i * 7 + n * 3));
  out[at('size')] = 100;
  for (const [name, v] of Object.entries(change)) out[at(name)] = v;
  return out;
}
const MOUTH = { 'lips.v1': 1.5, 'below.h0': 0.25, 'below.r': 0.47 };

/** What the reader sees `t` ms after the start: the prompt that is running decides how the face looks. */
function seen(t: number): { scores: Record<string, number>; patches: number[] } {
  let from = 0;
  for (const p of PROMPTS) {
    const to = from + p.readMs + p.holdMs;
    if (t < to) {
      const scores: Record<string, number> = { jawOpen: 0.05, browDownLeft: 0.05, noseSneerLeft: 0.05 };
      if (p.id === 'browsDown') scores.browDownLeft = 0.6;
      if (p.id === 'nose') scores.noseSneerLeft = 0.5;
      return { scores, patches: face(p.id === 'tongue' ? MOUTH : {}, Math.floor(t / TICK)) };
    }
    from = to;
  }
  return { scores: {}, patches: face() };
}
const END_OF_PROMPT = (count: number) => PROMPTS.slice(0, count).reduce((ms, p) => ms + p.readMs + p.holdMs, 0);

function setup(ctx: LoopCtx = createCtx()) {
  const fa = { ctxRef: { current: ctx }, setSetupKept: vi.fn() };
  const onClose = vi.fn();
  // As on the page: whether a setup is kept outlives the panel.
  function Page({ open }: { open: boolean }) {
    const [setupKept, setKept] = useState(false);
    const [setSetupKept] = useState(() => (kept: SetStateAction<boolean>) => { fa.setSetupKept(kept); setKept(kept); });
    return open ? <PullFaces fa={{ ctxRef: fa.ctxRef, setupKept, setSetupKept }} onClose={onClose} /> : null;
  }
  const view = render(<Page open />);
  const reopen = () => { view.rerender(<Page open={false} />); view.rerender(<Page open />); };
  return { ctx, fa, onClose, reopen, ...view };
}

/** Let `ms` pass, giving the loop's recorder a reading every 50 ms as a camera would. `face: false`: nobody in view. */
function run(ctx: LoopCtx, from: number, to: number, o: { face?: boolean } = {}) {
  for (let t = from; t < to; t += TICK) {
    act(() => {
      vi.advanceTimersByTime(TICK);
      const s = seen(t);
      if (o.face === false) { ctx.recorder?.(null, null); return; }
      ctx.recorder?.(s.scores, s.patches, NO_TURN);
    });
  }
}
const start = () => fireEvent.click(screen.getByRole('button', { name: 'Start' }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('PullFaces before it starts', () => {
  it('has the heading, the text, one primary Start and Close', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Pull faces for 20 seconds' })).toBeTruthy();
    expect(screen.getByText('Nine quick faces. It helps the avatar copy your nose, cheeks, tongue and brows. You can stop at any time.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('reads no picture numbers until it starts, and not after it stops', () => {
    const { ctx } = setup();
    expect(ctx.recorder).toBeNull();
    start();
    expect(ctx.recorder).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(ctx.recorder).toBeNull();
  });
});

describe('PullFaces while it runs', () => {
  it('starts with the resting face, one tip at a time with its own words, the count and the seconds', () => {
    const { ctx } = setup();
    start();
    expect(screen.getByText('Relax your face and look at the camera')).toBeTruthy();
    expect(screen.getByText('1 of 9')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    run(ctx, 0, END_OF_PROMPT(1) + TICK);
    expect(screen.getByText('Brows up!')).toBeTruthy();
    expect(screen.getByText('2 of 9')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  });
});

describe('stopping', () => {
  it('after 4 prompts keeps what those taught and nothing of the rest', () => {
    const { ctx, fa } = setup();
    start();
    run(ctx, 0, END_OF_PROMPT(4) + 200);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByText('Stopped. It keeps what it has.')).toBeTruthy();
    expect(ctx.profile.rest.browDownLeft).toBeCloseTo(0.05, 2);
    expect(ctx.profile.biggest.browDownLeft).toBeGreaterThan(0.4);
    expect(ctx.profile.biggest.noseSneerLeft).toBeGreaterThan(0.3);
    expect(ctx.profile.biggest.eyeSquintLeft).toBeUndefined();
    expect(ctx.personal.weights.nose).toBeTruthy();
    // The tongue was not reached: the rule that works for everybody stays.
    expect(ctx.personal.weights.tongue).toEqual(newStranger().weights.tongue);
    expect(ctx.personal.weights.cheekLeft).toBeUndefined();
    expect(fa.setSetupKept).toHaveBeenCalledWith(true);
    expect(ctx.recorder).toBeNull();
    expect(screen.getByRole('button', { name: 'Forget my setup' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it('a prompt that was running is not kept', () => {
    const { ctx } = setup();
    start();
    run(ctx, 0, END_OF_PROMPT(2) + 1200);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(ctx.profile.biggest.browDownLeft).toBeUndefined();
    expect(ctx.profile.rest.jawOpen).toBeDefined();
  });

  it('before the resting face is read changes nothing', () => {
    const { ctx, fa } = setup();
    start();
    run(ctx, 0, 2500);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByText("Couldn't see your face. Try again.")).toBeTruthy();
    expect(ctx.profile).toBe(EMPTY_PROFILE);
    expect(ctx.restTurn).toBe(NO_TURN);
    expect(ctx.personal).toEqual(newStranger());
    expect(fa.setSetupKept).not.toHaveBeenCalled();
    // "Try again" has to be possible, and there is nothing to forget.
    expect(screen.queryByRole('button', { name: 'Forget my setup' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByText('1 of 9')).toBeTruthy();
  });

  it('a whole run with nobody in view changes nothing', () => {
    const { ctx, fa } = setup();
    start();
    run(ctx, 0, END_OF_PROMPT(9) + 300, { face: false });
    expect(screen.getByText("Couldn't see your face. Try again.")).toBeTruthy();
    expect(ctx.profile).toBe(EMPTY_PROFILE);
    expect(ctx.personal).toEqual(newStranger());
    expect(fa.setSetupKept).not.toHaveBeenCalled();
  });

  it('the camera or page going away keeps what ran to its end', () => {
    const { ctx, fa, unmount } = setup();
    start();
    run(ctx, 0, END_OF_PROMPT(4) + 200);
    unmount();
    expect(ctx.profile.biggest.browDownLeft).toBeGreaterThan(0.4);
    expect(fa.setSetupKept).toHaveBeenCalledWith(true);
    expect(ctx.recorder).toBeNull();
    expect(ctx.calibMode).toBe('none');
  });

  it('a hidden page keeps what ran to its end', () => {
    const { ctx } = setup();
    start();
    run(ctx, 0, END_OF_PROMPT(4) + 200);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    hidden.mockRestore();
    expect(screen.getByText('Stopped. It keeps what it has.')).toBeTruthy();
    expect(ctx.profile.biggest.browDownLeft).toBeGreaterThan(0.4);
  });
});

describe('a finished setup', () => {
  function finished() {
    const s = setup();
    start();
    run(s.ctx, 0, END_OF_PROMPT(9) + 200);
    return s;
  }

  it('says so, sets the personal range and lifts the tongue when the mouth patches change', () => {
    const { ctx, fa } = finished();
    expect(screen.getByText('Done. The avatar now knows your face.')).toBeTruthy();
    expect(fa.setSetupKept).toHaveBeenCalledWith(true);
    expect(ctx.personal.weights.nose).toBeTruthy();
    if (!ctx.personal) return;
    expect(personalAmounts(ctx.personal, face(MOUTH, 99), NO_TURN, { smile: 0, jaw: 0.6 }).tongueOut ?? 0).toBeGreaterThan(0.5);
    expect(personalAmounts(ctx.personal, face({}, 99), NO_TURN, { smile: 0, jaw: 0.6 }).tongueOut ?? 0).toBeLessThan(0.1);
    expect(ctx.recorder).toBeNull();
    expect(ctx.calibMode).toBe('none');
  });

  it('sets the head effect and starts the loop\'s own resting face afresh', () => {
    const s = setup();
    s.ctx.quietRest.settled = true;
    start();
    run(s.ctx, 0, END_OF_PROMPT(9) + 200);
    expect(s.ctx.headEffect).not.toBeNull();
    expect(s.ctx.quietRest.settled).toBe(false);
    expect(s.ctx.quietRest.first).toEqual([]);
  });

  it('a second of ordinary readings afterwards does not undo the learned ranges', () => {
    const { ctx } = finished();
    const biggest = { ...ctx.profile.biggest };
    const weights = JSON.parse(JSON.stringify(ctx.personal?.weights)) as unknown;
    const rest = ctx.profile.rest.jawOpen;
    const frame = { readyState: 4, currentTime: 0, videoWidth: 640, videoHeight: 480 };
    const calm = { faceBlendshapes: [{ categories: Object.entries({ jawOpen: 0.05, browDownLeft: 0.05, noseSneerLeft: 0.05 }).map(([categoryName, score]) => ({ categoryName, score })) }], faceLandmarks: [], facialTransformationMatrixes: [] };
    ctx.landmarker = { detectForVideo: () => calm, close: () => undefined } as unknown as Landmarker;
    for (let i = 0; i < 40; i++) {
      frame.currentTime += 0.033;
      detectIfDue(ctx, frame as unknown as HTMLVideoElement, 100000 + i * 33);
    }
    expect(ctx.readings.perSecond(100000 + 40 * 33)).toBeGreaterThan(0);
    expect(ctx.profile.biggest).toEqual(biggest);
    expect(JSON.parse(JSON.stringify(ctx.personal?.weights))).toEqual(weights);
    expect(ctx.profile.rest.jawOpen).toBeCloseTo(rest ?? 0, 1);
  });

  it('Forget my setup empties everything', () => {
    const { ctx, fa } = finished();
    fireEvent.click(screen.getByRole('button', { name: 'Forget my setup' }));
    expect(ctx.profile).toBe(EMPTY_PROFILE);
    expect(ctx.restTurn).toBe(NO_TURN);
    expect(ctx.personal).toEqual(newStranger());
    expect(ctx.headEffect).toBeNull();
    expect(ctx.quietRest.settled).toBe(false);
    expect(fa.setSetupKept).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  it('can still be forgotten after the panel was closed and opened again', () => {
    const { ctx, reopen } = finished();
    reopen();
    expect(screen.getByRole('button', { name: 'Start again' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Forget my setup' }));
    expect(ctx.personal).toEqual(newStranger());
    expect(screen.queryByRole('button', { name: 'Forget my setup' })).toBeNull();
  });

  it('a second run that is stopped early leaves the finished one as it was', () => {
    const { ctx } = finished();
    const { personal, profile, headEffect } = ctx;
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    run(ctx, 0, END_OF_PROMPT(2) + 200);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByText('Stopped. It keeps what it has.')).toBeTruthy();
    expect(ctx.personal).toBe(personal);
    expect(ctx.profile).toBe(profile);
    expect(ctx.headEffect).toBe(headEffect);
  });

  it('Close closes the panel', () => {
    const { onClose } = finished();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
