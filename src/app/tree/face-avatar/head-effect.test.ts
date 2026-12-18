import { describe, expect, it } from 'vitest';
import { learnHeadEffect, readerTrust, withoutHeadEffect, type NodReading } from './head-effect';
import { NO_TURN, type Quat } from './pose';

const tip = (deg: number): Quat => [Math.sin((deg * Math.PI) / 360), 0, 0, Math.cos((deg * Math.PI) / 360)];
const nod: NodReading[] = Array.from({ length: 60 }, (_, i) => {
  const deg = 20 * Math.sin(i / 5);
  return { turn: tip(deg), scores: { browDownLeft: 0.1 + 0.02 * Math.max(0, deg), jawOpen: 0.1 - 0.001 * Math.max(0, deg) } };
});
const REST = { browDownLeft: 0.1, jawOpen: 0.1 };
const effect = learnHeadEffect(nod, REST, NO_TURN);

describe('what a nod does to the scores', () => {
  it('takes most of the false brow out on a 15 degree nod, and a real frown during the nod still shows', () => {
    const still = withoutHeadEffect({ browDownLeft: 0.4 }, effect, NO_TURN, tip(15)).browDownLeft ?? 0;
    expect(still - 0.1).toBeLessThan(0.05);
    expect((withoutHeadEffect({ browDownLeft: 0.8 }, effect, NO_TURN, tip(15)).browDownLeft ?? 0) - still).toBeCloseTo(0.4, 5);
  });
  it('changes nothing with the head at rest, the other way round, or without a setup', () => {
    expect(withoutHeadEffect({ browDownLeft: 0.4 }, effect, NO_TURN, NO_TURN).browDownLeft).toBeCloseTo(0.4, 5);
    expect(withoutHeadEffect({ browDownLeft: 0.4 }, effect, NO_TURN, tip(-15)).browDownLeft).toBeCloseTo(0.4, 5);
    expect(withoutHeadEffect({ browDownLeft: 0.4 }, null, NO_TURN, tip(15)).browDownLeft).toBe(0.4);
  });
  it('never adds to a brow score that a nod hides, and leaves the mouth alone', () => {
    const hides = learnHeadEffect(nod.map((n) => ({ ...n, scores: { browDownLeft: 0.05, jawOpen: 0.6 } })), REST, NO_TURN);
    expect(withoutHeadEffect({ browDownLeft: 0.3, jawOpen: 0.4 }, hides, NO_TURN, tip(15))).toEqual({ browDownLeft: 0.3, jawOpen: 0.4 });
  });
  it('takes out no more beyond the nod that was shown', () => {
    const at = (deg: number) => withoutHeadEffect({ browDownLeft: 1 }, effect, NO_TURN, tip(deg)).browDownLeft;
    expect(at(60)).toBeCloseTo(at(30) ?? 0, 5);
  });
});

describe('believing the reader about a movement the setup taught', () => {
  const side = (deg: number): Quat => [0, Math.sin((deg * Math.PI) / 360), 0, Math.cos((deg * Math.PI) / 360)];
  const tilt = (deg: number): Quat => [0, 0, Math.sin((deg * Math.PI) / 360), Math.cos((deg * Math.PI) / 360)];
  it('fades with a nod, both ways, and not with a turn or a tilt', () => {
    expect(readerTrust(NO_TURN, tip(3))).toBe(1);
    expect(readerTrust(NO_TURN, tip(15))).toBe(0);
    expect(readerTrust(NO_TURN, tip(-15))).toBe(0);
    expect(readerTrust(NO_TURN, side(25))).toBe(1);
    expect(readerTrust(NO_TURN, tilt(25))).toBe(1);
  });
  it('counts from how this person holds the head, and believes the reader when no direction was read', () => {
    expect(readerTrust(tip(15), tip(16))).toBe(1);
    expect(readerTrust(NO_TURN, null)).toBe(1);
  });
});
