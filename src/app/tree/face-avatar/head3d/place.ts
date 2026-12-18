/**
 * @file place.ts
 * @description How present the avatar is and where it sits in its square frame. The caller already smooths and mirrors
 * both, so nothing here animates: these only keep them inside what the frame can show.
 */
import type { AvatarFrame, Place } from '../expression';
import { clamp } from '../signal';

export const PLACE_MIN_SCALE = 0.6;
export const PLACE_MAX_SCALE = 1.5;
/** In shares of the frame's width: the head can never be moved out of the frame altogether. */
export const PLACE_MAX_OFFSET = 0.25;

/** A number that is not a number must not hide or lose the head: it counts as the usual value. */
const real = (v: number, usual: number) => (Number.isFinite(v) ? v : usual);

/** 1 when missing. */
export const presenceOf = (frame: AvatarFrame): number => clamp(real(frame.presence ?? 1, 1), 0, 1);

export function clampPlace(place: Place | undefined): Place {
  if (!place) return { x: 0, y: 0, scale: 1 };
  return {
    x: clamp(real(place.x, 0), -PLACE_MAX_OFFSET, PLACE_MAX_OFFSET),
    y: clamp(real(place.y, 0), -PLACE_MAX_OFFSET, PLACE_MAX_OFFSET),
    scale: clamp(real(place.scale, 1), PLACE_MIN_SCALE, PLACE_MAX_SCALE),
  };
}

/** The flat drawings: opacity and a transform, only for the fields the frame really carries. */
export function flatStyle(frame: AvatarFrame): { opacity?: number; transform?: string } {
  const out: { opacity?: number; transform?: string } = {};
  if (frame.presence !== undefined) out.opacity = presenceOf(frame);
  if (frame.place) {
    const p = clampPlace(frame.place);
    // translate() percentages are of the box itself, which is the square frame; y up on screen is negative in CSS.
    out.transform = `translate(${p.x * 100}%, ${-p.y * 100}%) scale(${p.scale})`;
  }
  return out;
}
