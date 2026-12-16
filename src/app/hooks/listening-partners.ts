/**
 * @file listening-partners.ts
 * @description P1767, P1857 (D6): who can be asked to listen in this call. Anyone in it: a person who has not opted in
 * sees the principle when they accept.
 */

/** The people in the call other than `selfId`: each person once, however many tiles they have. */
export function othersInCall(selfId: string | null | undefined, participantIds: readonly string[]): string[] {
  return [...new Set(participantIds)].filter((id) => id !== selfId);
}

/** P1767: with exactly one person to ask, there is nothing to choose. */
export function soleOtherInCall(selfId: string | null | undefined, participantIds: readonly string[]): string | null {
  const others = othersInCall(selfId, participantIds);
  return others.length === 1 ? (others[0] ?? null) : null;
}
