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

/**
 * The positions the given people hold on the given points, in ONE request. Filtered by both ids: the point ids alone would fetch every
 * position on a popular point.
 */
export async function readPositionsOfUsers(pointIds: readonly string[], userIds: readonly string[]): Promise<PointPositionWithUser[]> {
  if (pointIds.length === 0 || userIds.length === 0) return [];
  const { data, error } = await supabase.from('point_positions').select(USER_JOIN).in('point_id', [...pointIds]).in('user_id', [...userIds]);
  if (error) throwDbError('readPositionsOfUsers', error, `readPositionsOfUsers failed: ${error.message}`);
  return ((data ?? []) as unknown as DbPositionWithUser[]).map(mapPositionWithUserFromDb);
}

export type PositionCounts = Record<PositionType, number>;
export type PointSpread = { counts: PositionCounts; mine: PointPosition | null };

const zero = (): PositionCounts => ({ strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree: 0, strongly_agree: 0 });

type SpreadRow = { id: string; point_id: string; user_id: string; position: PositionType | null; reasoning: string | null; created_at: string; updated_at: string };

/**
 * The spread of every point given AND the viewer's own position on each, from ONE query, so both come from the same database snapshot:
 * a card adds the viewer's optimistic vote to these counts, and counts and own vote read apart could count it twice.
 */
export async function readPointSpreads(pointIds: readonly string[], viewerId: string): Promise<Map<string, PointSpread>> {
  const out = new Map<string, PointSpread>();
  if (pointIds.length === 0) return out;
  const { data, error } = await supabase
    .from('point_positions')
    .select('id, point_id, user_id, position, reasoning, created_at, updated_at')
    .in('point_id', [...pointIds])
    .limit(MAX_ROWS);
  if (error) throwDbError('readPointSpreads', error, `readPointSpreads failed: ${error.message}`);
  const rows = (data ?? []) as SpreadRow[];
  if (rows.length >= MAX_ROWS) throw new Error('readPointSpreads: row cap reached, the spread may be cut short');
  for (const id of pointIds) out.set(id, { counts: zero(), mine: null });
  for (const r of rows) {
    const spread = out.get(r.point_id);
    if (!spread || !r.position) continue;
    if (r.position in spread.counts) spread.counts[r.position] += 1;
    if (r.user_id === viewerId) {
      spread.mine = { id: r.id, pointId: r.point_id, userId: r.user_id, position: r.position, reasoning: r.reasoning ?? undefined, createdAt: r.created_at, updatedAt: r.updated_at } as PointPosition;
    }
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
