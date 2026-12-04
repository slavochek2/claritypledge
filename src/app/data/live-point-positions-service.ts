/**
 * @file live-point-positions-service.ts
 * @description P1772: the reads and the Realtime feed behind a shared point's live positions. Unlike the points service's
 * single reads, both reads THROW on a failure: a failed read must be told apart from "no position" (spec item 3).
 * Every read goes through the reader's own row security; nothing here widens who can read a position.
 */
import { supabase } from '@/lib/supabase';
import type { PointPosition, PointPositionWithUser, PositionType } from '@/app/types';
import { mapPositionWithUserFromDb } from './points-service-real';
import { throwDbError } from './db-error-logger';

type DbPositionWithUser = Parameters<typeof mapPositionWithUserFromDb>[0];

const USER_JOIN = `*, user:profiles!point_positions_user_id_fkey ( id, name, slug, avatar_color, avatar_url, ears_count, has_pledged )`;

/** The API's row cap (supabase/config.toml max_rows). A read that hits it may be cut short, so it is treated as failed. */
export const MAX_ROWS = 1000;

export type PositionCounts = Record<PositionType, number>;
/** One point as read: its spread, the viewer's own position, and every position with its person (the sharer's row is among them). */
export type LivePointRead = { counts: PositionCounts; mine: PointPosition | null; rows: PointPositionWithUser[] };

const zero = (): PositionCounts => ({ strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree: 0, strongly_agree: 0 });

/**
 * Every position on the given points, with its person, in ONE query: the counts, the viewer's own position, the shown people's rows and
 * every row id (so anyone's removal is recognised) all come from one database snapshot. A card adds the viewer's optimistic vote to these
 * counts, so counts and own vote read apart could count it twice. A read that reaches the API's row cap is treated as failed.
 */
export async function readLivePoints(pointIds: readonly string[], viewerId: string): Promise<Map<string, LivePointRead>> {
  const out = new Map<string, LivePointRead>();
  if (pointIds.length === 0) return out;
  const { data, error } = await supabase.from('point_positions').select(USER_JOIN).in('point_id', [...pointIds]).limit(MAX_ROWS);
  if (error) throwDbError('readLivePoints', error, `readLivePoints failed: ${error.message}`);
  const rows = ((data ?? []) as unknown as DbPositionWithUser[]).map(mapPositionWithUserFromDb);
  if (rows.length >= MAX_ROWS) {
    // A batch at the cap: read each point alone, so one popular point never fails the cards beside it (a single point at the cap fails).
    if (pointIds.length === 1) throw new Error('readLivePoints: row cap reached, the spread may be cut short');
    const parts = await Promise.allSettled(pointIds.map((p) => readLivePoints([p], viewerId)));
    const failed = parts.some((r) => r.status === 'rejected');
    for (const r of parts) if (r.status === 'fulfilled') for (const [p, v] of r.value) out.set(p, v);
    if (failed && out.size === 0) throw new Error('readLivePoints: row cap reached on every point');
    return out;
  }
  for (const id of pointIds) out.set(id, { counts: zero(), mine: null, rows: [] });
  for (const r of rows) {
    const point = out.get(r.pointId);
    if (!point) continue;
    point.rows.push(r);
    if (!r.position) continue;
    if (r.position in point.counts) point.counts[r.position] += 1;
    if (r.userId === viewerId) point.mine = r;
  }
  return out;
}

export type ChannelState = 'joined' | 'rejoined' | 'failed';

/**
 * One channel for the watched points: inserts and updates filtered to them (row security applies to these payloads, so a private point's
 * change reaches only its readers), and removals, which cannot be filtered and carry only the row's generated id (default replica
 * identity), sent to every subscriber, the rule chat reactions already follow (P1652). The caller matches a removal against the ids it holds.
 */
export function subscribeToPositions(
  pointIds: readonly string[],
  on: { change: (pointId: string) => void; remove: (rowId: string) => void; state: (s: ChannelState) => void },
): () => void {
  const filter = `point_id=in.(${pointIds.join(',')})`;
  const changed = (p: { new: unknown }) => {
    const id = (p.new as { point_id?: string } | null)?.point_id;
    if (id) on.change(id);
  };
  let joined = false;
  const channel = supabase
    .channel(`point-positions:${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'point_positions', filter }, changed)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'point_positions', filter }, changed)
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'point_positions' }, (p) => {
      const id = (p.old as { id?: string } | null)?.id;
      if (id) on.remove(id);
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        on.state(joined ? 'rejoined' : 'joined');
        joined = true;
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        on.state('failed');
      }
    });
  return () => {
    void supabase.removeChannel(channel);
  };
}
