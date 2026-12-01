/**
 * @file call-listening-game.ts
 * @description P1725: Supabase queries, SECURITY DEFINER RPCs, and chat-channel event bus for
 * the Listening Game inside event calls. Pure types & mappers live in call-listening-types.ts.
 */
import { supabase } from '@/lib/supabase';
import {
  mapListeningCheckRow,
  mapListeningRoundRow,
  type CardSide,
  type ListeningCheck,
  type ListeningCheckRow,
  type ListeningRound,
  type ListeningRoundRow,
  type PointListeningSummary,
} from './call-listening-types';

export * from './call-listening-types';

const ROUND_COLUMNS =
  'id, call_id, conversation_id, event_id, thread_root_id, point_id, starter_id, partner_id, ' +
  'speaker_id, listener_id, speaker_card, listener_card, status, decline_reason, paused, paused_by, ' +
  'paused_at, current_check_index, last_ring_by, last_ring_at, ring_seq, ended_by, end_reason, ' +
  'created_at, accepted_at, ended_at';

const CHECK_COLUMNS =
  'id, round_id, conversation_id, check_index, asked_by, speaker_id, listener_id, ' +
  'speaker_answered, listener_answered, speaker_rating, listener_rating, ' +
  'verified_understanding, rating_gap, revealed_at, created_at';

export async function getConversationListeningState(
  conversationId: string,
): Promise<{ rounds: ListeningRound[]; checks: ListeningCheck[] }> {
  const [roundsRes, checksRes] = await Promise.all([
    supabase
      .from('call_listening_rounds')
      .select(ROUND_COLUMNS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('call_listening_checks')
      .select(CHECK_COLUMNS)
      .eq('conversation_id', conversationId)
      .order('check_index', { ascending: true })
      .limit(200),
  ]);
  if (roundsRes.error) throw new Error(`listening rounds read failed: ${roundsRes.error.message}`);
  if (checksRes.error) throw new Error(`listening checks read failed: ${checksRes.error.message}`);
  return {
    rounds: ((roundsRes.data ?? []) as unknown as ListeningRoundRow[]).map(mapListeningRoundRow),
    checks: ((checksRes.data ?? []) as unknown as ListeningCheckRow[]).map(mapListeningCheckRow),
  };
}

export async function getListeningRoundByRoot(
  conversationId: string,
  threadRootId: string,
): Promise<{ round: ListeningRound | null; checks: ListeningCheck[] }> {
  const { data: roundData, error: roundErr } = await supabase
    .from('call_listening_rounds')
    .select(ROUND_COLUMNS)
    .eq('conversation_id', conversationId)
    .eq('thread_root_id', threadRootId)
    .maybeSingle();
  if (roundErr) throw new Error(`listening round read failed: ${roundErr.message}`);
  if (!roundData) return { round: null, checks: [] };
  const round = mapListeningRoundRow(roundData as unknown as ListeningRoundRow);
  const { data: checkData, error: checkErr } = await supabase
    .from('call_listening_checks')
    .select(CHECK_COLUMNS)
    .eq('round_id', round.id)
    .order('check_index', { ascending: true });
  if (checkErr) throw new Error(`listening checks read failed: ${checkErr.message}`);
  return {
    round,
    checks: ((checkData ?? []) as unknown as ListeningCheckRow[]).map(mapListeningCheckRow),
  };
}

/** Batched read of listening round results attached to points in an event chat (no N+1). */
export async function getPointListeningSummaries(
  conversationId: string,
  pointIds: string[],
): Promise<Record<string, PointListeningSummary[]>> {
  if (pointIds.length === 0) return {};
  const { data: roundData, error: roundErr } = await supabase
    .from('call_listening_rounds')
    .select(ROUND_COLUMNS)
    .eq('conversation_id', conversationId)
    .in('point_id', pointIds)
    .in('status', ['active', 'ended'])
    .order('created_at', { ascending: false });
  if (roundErr) throw new Error(`point listening rounds read failed: ${roundErr.message}`);
  const rounds = ((roundData ?? []) as unknown as ListeningRoundRow[]).map(mapListeningRoundRow);
  if (rounds.length === 0) return {};

  const roundIds = rounds.map((r) => r.id);
  const { data: checkData, error: checkErr } = await supabase
    .from('call_listening_checks')
    .select(CHECK_COLUMNS)
    .in('round_id', roundIds)
    .not('revealed_at', 'is', null)
    .order('check_index', { ascending: true });
  if (checkErr) throw new Error(`point listening checks read failed: ${checkErr.message}`);
  const checks = ((checkData ?? []) as unknown as ListeningCheckRow[]).map(mapListeningCheckRow);

  const checksByRound = new Map<string, ListeningCheck[]>();
  for (const c of checks) {
    const arr = checksByRound.get(c.roundId) ?? [];
    arr.push(c);
    checksByRound.set(c.roundId, arr);
  }

  const result: Record<string, PointListeningSummary[]> = {};
  for (const r of rounds) {
    if (!r.pointId) continue;
    const roundChecks = checksByRound.get(r.id) ?? [];
    if (roundChecks.length === 0) continue;
    const list = result[r.pointId] ?? [];
    list.push({
      pointId: r.pointId,
      roundId: r.id,
      threadRootId: r.threadRootId,
      speakerId: r.speakerId,
      listenerId: r.listenerId,
      status: r.status,
      checks: roundChecks,
      lastVerified: roundChecks[roundChecks.length - 1] ?? null,
    });
    result[r.pointId] = list;
  }
  return result;
}

export async function startListeningRound(
  conversationId: string,
  partnerId: string,
  starterRole: CardSide = 'speaker',
  pointId: string | null = null,
): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_start_round', {
    p_conversation_id: conversationId,
    p_partner_id: partnerId,
    p_starter_role: starterRole,
    p_point_id: pointId,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function acceptListeningRound(
  roundId: string,
): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await supabase.rpc('lg_accept_round', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  const raw = data as unknown as { round: ListeningRoundRow; check: ListeningCheckRow };
  return { round: mapListeningRoundRow(raw.round), check: mapListeningCheckRow(raw.check) };
}

export async function declineListeningRound(roundId: string, reason: string): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_decline_round', { p_round_id: roundId, p_reason: reason });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function cancelListeningRound(roundId: string): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_cancel_round', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function flipListeningCard(roundId: string): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_flip_card', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function setListeningRoundPaused(roundId: string, paused: boolean): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_set_paused', { p_round_id: roundId, p_paused: paused });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function ringListeningBell(roundId: string): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_ring_bell', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

export async function submitListeningRating(
  roundId: string,
  checkIndex: number,
  rating: number,
): Promise<ListeningCheck> {
  const { data, error } = await supabase.rpc('lg_submit_rating', {
    p_round_id: roundId,
    p_check_index: checkIndex,
    p_rating: rating,
  });
  if (error) throw new Error(error.message);
  return mapListeningCheckRow(data as unknown as ListeningCheckRow);
}

export async function askAgainListeningRound(
  roundId: string,
): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await supabase.rpc('lg_ask_again', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  const raw = data as unknown as { round: ListeningRoundRow; check: ListeningCheckRow };
  return { round: mapListeningRoundRow(raw.round), check: mapListeningCheckRow(raw.check) };
}

export async function endListeningRound(
  roundId: string,
  reason: 'ended' | 'left' = 'ended',
): Promise<ListeningRound> {
  const { data, error } = await supabase.rpc('lg_end_round', { p_round_id: roundId, p_reason: reason });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as unknown as ListeningRoundRow);
}

const roundListeners = new Set<(round: ListeningRound) => void>();
const checkListeners = new Set<(check: ListeningCheck) => void>();

export function onListeningRound(listener: (round: ListeningRound) => void): () => void {
  roundListeners.add(listener);
  return () => { roundListeners.delete(listener); };
}

export function onListeningCheck(listener: (check: ListeningCheck) => void): () => void {
  checkListeners.add(listener);
  return () => { checkListeners.delete(listener); };
}

export function emitListeningRound(row: ListeningRoundRow): void {
  if (!row?.id) return;
  const mapped = mapListeningRoundRow(row);
  roundListeners.forEach((l) => l(mapped));
}

export function emitListeningCheck(row: ListeningCheckRow): void {
  if (!row?.id) return;
  const mapped = mapListeningCheckRow(row);
  checkListeners.forEach((l) => l(mapped));
}
