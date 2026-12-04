/**
 * P1772: the live positions store reads the shown people's positions in one batched, people-filtered request
 * (live-point-positions-service). Older tests mock `pointsService.getPositionsForPoint(pointId)`; this adapter answers
 * the batched read from that same per-point mock, filtered to the people asked for, so their assertions stay as written.
 * Usage (inside a vi.mock factory): `vi.mock('@/app/data/live-point-positions-service', () => liveAdapter(() => mock.getPositionsForPoint))`.
 */
type Row = { userId: string } & Record<string, unknown>;

export function liveAdapter(perPoint: () => (pointId: string) => Promise<Row[]>) {
  return {
    readPositionsOfUsers: async (pointIds: readonly string[], userIds: readonly string[]) => {
      const lists = await Promise.all(pointIds.map(async (p) => ((await perPoint()(p)) ?? []).map((r) => ({ pointId: p, id: `${p}:${r.userId}`, ...r }))));
      return lists.flat().filter((r) => userIds.includes(r.userId));
    },
    readPointSpreads: async () => new Map(),
    // The store reads a point once the channel covering it has joined: join at once.
    subscribeToPositions: (_ids: readonly string[], on: { state: (s: 'joined') => void }) => {
      const t = setTimeout(() => on.state('joined'), 0);
      return () => clearTimeout(t);
    },
  };
}
