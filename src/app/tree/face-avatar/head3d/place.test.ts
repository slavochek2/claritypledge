import { describe, expect, it } from 'vitest';
import { NEUTRAL_FRAME, type AvatarFrame } from '../expression';
import { PLACE_MAX_OFFSET, PLACE_MAX_SCALE, PLACE_MIN_SCALE, clampPlace, flatStyle, presenceOf } from './place';

const frame = (over: Partial<AvatarFrame>): AvatarFrame => ({ ...NEUTRAL_FRAME, ...over });

describe('presenceOf', () => {
  it('is 1 when missing, so a frame without it draws as before', () => {
    expect(presenceOf(NEUTRAL_FRAME)).toBe(1);
  });
  it('keeps 0..1 and holds anything outside it', () => {
    expect(presenceOf(frame({ presence: 0 }))).toBe(0);
    expect(presenceOf(frame({ presence: 0.4 }))).toBe(0.4);
    expect(presenceOf(frame({ presence: 3 }))).toBe(1);
    expect(presenceOf(frame({ presence: -2 }))).toBe(0);
  });
  it('treats a number that is not a number as present, never as a hidden head', () => {
    expect(presenceOf(frame({ presence: Number.NaN }))).toBe(1);
  });
});

describe('clampPlace', () => {
  it('missing is the middle at the usual size', () => {
    expect(clampPlace(undefined)).toEqual({ x: 0, y: 0, scale: 1 });
  });
  it('passes a place inside the limits unchanged', () => {
    expect(clampPlace({ x: 0.15, y: -0.1, scale: 1.3 })).toEqual({ x: 0.15, y: -0.1, scale: 1.3 });
  });
  it('holds the head in the frame: scale 0.6 to 1.5, x and y within 0.25', () => {
    expect(clampPlace({ x: 9, y: -9, scale: 9 })).toEqual({ x: PLACE_MAX_OFFSET, y: -PLACE_MAX_OFFSET, scale: PLACE_MAX_SCALE });
    expect(clampPlace({ x: -9, y: 9, scale: 0 })).toEqual({ x: -PLACE_MAX_OFFSET, y: PLACE_MAX_OFFSET, scale: PLACE_MIN_SCALE });
    expect([PLACE_MIN_SCALE, PLACE_MAX_SCALE, PLACE_MAX_OFFSET]).toEqual([0.6, 1.5, 0.25]);
  });
  it('a number that is not a number falls back to the middle, not to a lost head', () => {
    expect(clampPlace({ x: Number.NaN, y: Number.NaN, scale: Number.NaN })).toEqual({ x: 0, y: 0, scale: 1 });
  });
});

describe('flatStyle', () => {
  it('draws nothing extra for a frame without presence or place', () => {
    expect(flatStyle(NEUTRAL_FRAME)).toEqual({});
  });
  it('fades with presence and moves with place (y up is up the screen)', () => {
    const s = flatStyle(frame({ presence: 0.5, place: { x: 0.15, y: -0.1, scale: 1.3 } }));
    expect(s.opacity).toBe(0.5);
    expect(s.transform).toBe('translate(15%, 10%) scale(1.3)');
  });
  it('at presence 0 the drawing is fully invisible', () => {
    expect(flatStyle(frame({ presence: 0 })).opacity).toBe(0);
  });
});
