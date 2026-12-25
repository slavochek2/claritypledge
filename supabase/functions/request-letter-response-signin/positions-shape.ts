/**
 * The shape check on the positions a reader sends with a letter response.
 *
 * It lives in its own file, with no imports, so the unit test that compares it with what the app can
 * send (src/tests/p839-parity-positions.test.ts) runs this code and not a copy of it (P1916). index.ts
 * calls it and uses the same id pattern for its other checks.
 *
 * It has no bound on `position`. A bound was considered and declined (P841); the two expected-fail
 * tests in that file record the gap.
 */

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PositionEntry {
  pointId: string;
  position: number;
}

export function isValidPositionsArray(arr: unknown): arr is PositionEntry[] {
  if (!Array.isArray(arr)) return false;
  return arr.every(
    (item) =>
      item !== null &&
      typeof item === 'object' &&
      typeof item.pointId === 'string' &&
      UUID_REGEX.test(item.pointId) &&
      typeof item.position === 'number',
  );
}
