/**
 * P1772: the live positions store reads the shown people's positions in one batched, people-filtered request
 * (live-point-positions-service). Older tests mock `pointsService.getPositionsForPoint(pointId)`; this adapter answers
 * the batched read from that same per-point mock, filtered to the people asked for, so their assertions stay as written.
 * Usage (inside a vi.mock factory): `vi.mock('@/app/data/live-point-positions-service', () => liveAdapter(() => mock.getPositionsForPoint))`.
 */
type Row = { userId: string } & Record<string, unknown>;

export function liveAdapter(perPoint: () => (pointId: string) => Promise<Row[]>) {
  return {
    // The store's one read: every position on the points, as the old per-point mock returns them.
    readLivePoints: async (pointIds: readonly string[], viewerId: string) => {
      const out = new Map<string, { counts: Record<string, number>; mine: Row | null; rows: Row[] }>();
      for (const p of pointIds) {
        const rows = ((await perPoint()(p)) ?? []).map((r) => ({ pointId: p, id: `${p}:${r.userId}`, ...r }));
        const counts: Record<string, number> = {};
        for (const r of rows) if (typeof r.position === 'string') counts[r.position] = (counts[r.position] ?? 0) + 1;
        out.set(p, { counts, mine: rows.find((r) => r.userId === viewerId && r.position) ?? null, rows });
      }
      return out;
    },
    // The store reads a point once the channel covering it has joined: join at once.
    subscribeToPositions: (_ids: readonly string[], on: { state: (s: 'joined') => void }) => {
      const t = setTimeout(() => on.state('joined'), 0);
      return () => clearTimeout(t);
    },
  };
}
