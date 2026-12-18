/**
 * @file head-place.ts
 * @description Where the person's head is, for the avatar to follow: moved and sized against where they usually sit, so
 * that somebody who holds the phone off-centre still has the avatar in the middle. Pure functions.
 */
import type { Place } from './expression';
import type { FacePoint } from './point-signals';

/** Centre in shares of the picture's width (x right and y down in the camera picture), and the size of the face there. */
export interface Spot { x: number; y: number; size: number }
export const MIDDLE: Place = { x: 0, y: 0, scale: 1 };

/** The usual place follows the person slowly: a lean is shown, a new seat becomes the middle. */
const HOME_MS = 15_000;
/** A gap in the readings counts as no more than this: coming back in a lean must still show the lean. */
const MAX_STEP_MS = 200;
/** The avatar's head fills its frame more than a face fills the camera picture, so it moves and grows a little less. */
const MOVE_SHARE = 0.7;
const GROW_SHARE = 0.7;

/** Eyes and forehead to chin together: turning the head narrows the one, nodding shortens the other. */
export function spotOf(points: FacePoint[], width: number, height: number): Spot | null {
  const [eyeA, eyeB, top, chin] = [points[33], points[263], points[10], points[152]];
  if (!eyeA || !eyeB || !top || !chin || !(width > 0) || !(height > 0)) return null;
  const tall = height / width;
  const size = Math.hypot(eyeA.x - eyeB.x, (eyeA.y - eyeB.y) * tall, top.x - chin.x, (top.y - chin.y) * tall);
  return size > 0 ? { x: (top.x + chin.x) / 2, y: ((top.y + chin.y) / 2) * tall, size } : null;
}

export function followHome(home: Spot | null, now: Spot, dtMs: number): Spot {
  if (!home) return now;
  const step = 1 - Math.exp(-Math.min(MAX_STEP_MS, Math.max(0, dtMs)) / HOME_MS);
  return { x: home.x + (now.x - home.x) * step, y: home.y + (now.y - home.y) * step, size: home.size + (now.size - home.size) * step };
}

/** Mirrored: a move to the right in the camera picture is one to the left on the screen. */
export const placeOf = (home: Spot, now: Spot): Place => ({
  x: -(now.x - home.x) * MOVE_SHARE, y: -(now.y - home.y) * MOVE_SHARE, scale: (now.size / home.size) ** GROW_SHARE,
});

export function glidePlace(from: Place, to: Place, step: number): Place {
  return { x: from.x + (to.x - from.x) * step, y: from.y + (to.y - from.y) * step, scale: from.scale + (to.scale - from.scale) * step };
}
