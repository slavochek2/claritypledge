import { describe, expect, it } from 'vitest';
import { followHome, placeOf, spotOf, type Spot } from './head-place';
import type { FacePoint } from './point-signals';

const points = (cx: number, cy: number, k: number): FacePoint[] => {
  const out: FacePoint[] = Array.from({ length: 478 }, () => ({ x: cx, y: cy, z: 0 }));
  out[33] = { x: cx - 0.1 * k, y: cy, z: 0 };
  out[263] = { x: cx + 0.1 * k, y: cy, z: 0 };
  out[10] = { x: cx, y: cy - 0.2 * k, z: 0 };
  out[152] = { x: cx, y: cy + 0.2 * k, z: 0 };
  return out;
};
const at = (...a: Parameters<typeof points>): Spot => {
  const s = spotOf(points(...a), 640, 480);
  if (!s) throw new Error('no spot');
  return s;
};

describe('where the head is', () => {
  it('is the middle at the usual place, also for a phone held off-centre', () => {
    expect(placeOf(at(0.3, 0.6, 1), at(0.3, 0.6, 1))).toEqual({ x: -0, y: -0, scale: 1 });
  });
  it('is mirrored sideways, up is up, closer is larger', () => {
    const home = at(0.5, 0.5, 1);
    expect(placeOf(home, at(0.6, 0.5, 1)).x).toBeLessThan(0);
    expect(placeOf(home, at(0.5, 0.4, 1)).y).toBeGreaterThan(0);
    expect(placeOf(home, at(0.5, 0.5, 1.4)).scale).toBeGreaterThan(1.1);
  });
  it('a lean stays a lean for seconds, a new seat becomes the middle within a minute', () => {
    let home = followHome(null, at(0.5, 0.5, 1), 0);
    for (let i = 0; i < 60; i++) home = followHome(home, at(0.6, 0.5, 1), 33);
    expect(home.x).toBeLessThan(0.52);
    for (let i = 0; i < 1800; i++) home = followHome(home, at(0.6, 0.5, 1), 33);
    expect(home.x).toBeGreaterThan(0.59);
  });
  it('coming back after ten seconds in a lean still shows the lean', () => {
    const home = followHome(at(0.5, 0.5, 1), at(0.6, 0.5, 1), 10_000);
    expect(home.x).toBeLessThan(0.502);
  });
  it('says nothing without points', () => { expect(spotOf([], 640, 480)).toBeNull(); });
});
