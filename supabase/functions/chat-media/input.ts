/** P1813: request-shape checks and the storage keys chat-media builds (never taken from a client). */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);
export const optionalUuid = (v: unknown): string | null | undefined =>
  v === undefined || v === null ? null : isUuid(v) ? v : undefined;
export const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/** Length-independent comparison so the secret check does not leak a prefix through timing. */
export function secretMatches(given: string | null, expected: string): boolean {
  if (!expected || given === null) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export const pendingKey = (conv: string, user: string, id: string, thumb: boolean) =>
  `pending/${conv.toLowerCase()}/${user.toLowerCase()}/${id.toLowerCase()}${thumb ? '_t' : ''}.jpg`;
export const permanentKey = (id: string, thumb: boolean) => `m/${id.toLowerCase()}${thumb ? '_t' : ''}.jpg`;
