/**
 * @file listening-partners.ts
 * @description P1767: who a Speaker can ask in this call.
 */

/** The people in the call, other than `selfId`, who opted in: each person once, however many tiles they have. */
export function optedInOthers(optedInIds: ReadonlySet<string>, selfId: string | null | undefined, participantIds: readonly string[]): string[] {
  return [...new Set(participantIds)].filter((id) => id !== selfId && optedInIds.has(id));
}

/** P1767: with exactly one person to ask, there is nothing to choose. */
export function soleOptedInOther(optedInIds: ReadonlySet<string>, selfId: string | null | undefined, participantIds: readonly string[]): string | null {
  const others = optedInOthers(optedInIds, selfId, participantIds);
  return others.length === 1 ? (others[0] ?? null) : null;
}
