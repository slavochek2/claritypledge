/**
 * @file call-listening-game.ts
 * @description P1725: Supabase queries, SECURITY DEFINER RPCs, and chat-channel event bus for
 * the Listening Game inside event calls. Pure types & monotonic mergers live in call-listening-types.ts.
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
interface ListeningQueryChain {
  select: (cols: string) => ListeningQueryChain;
  eq: (col: string, val: unknown) => ListeningQueryChain;
  in: (col: string, vals: readonly unknown[]) => ListeningQueryChain;
  order: (col: string, opts: { ascending: boolean }) => ListeningQueryChain;
  limit: (n: number) => ListeningQueryChain;
  maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }>;
  then: Promise<{ data: unknown; error: { message: string } | null }>['then'];
}
interface ListeningDbClient {
  from: (table: string) => ListeningQueryChain;
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
}
// Typed narrow boundary for P1725 tables/RPCs before generated supabase.ts includes them.
const untypedSupabase = supabase as unknown as ListeningDbClient;

/**
 * Fetch all opted-in user IDs for an event (matching server `_lg_is_opted_in`:
 * `COALESCE(event_room_members.opted_in, event_preparations.opted_in, false)`).
 */
export async function getEventOptedInUserIds(eventId: string): Promise<Set<string>> {
  const { data, error } = await untypedSupabase.rpc('lg_get_opted_in_users', {
    p_event_id: eventId,
  });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { user_id: string }[];
  return new Set(rows.map((r) => r.user_id).filter(Boolean));
}

const isTabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** Sentinel thrown when the tab becomes hidden before/between multi-stage reads so callers defer and re-fetch on visible. */
export class HiddenTabDeferredError extends Error {
  constructor() {
    super('deferred while tab is hidden');
    this.name = 'HiddenTabDeferredError';
  }
}

export function isHiddenTabDeferredError(err: unknown): boolean {
  return err instanceof HiddenTabDeferredError;
}

/**
 * Fetch recent rounds for a conversation plus ALL checks belonging to those rounds
 * (scoped by round_id IN (...), visibility-gated between stages per metered-services rule 3).
 */
export async function getConversationListeningState(conversationId: string): Promise<{
  rounds: ListeningRound[];
  checksByRound: Map<string, ListeningCheck[]>;
}> {
  const checksByRound = new Map<string, ListeningCheck[]>();
  if (isTabHidden()) throw new HiddenTabDeferredError();

  const { data: roundData, error: roundsErr } = await untypedSupabase
    .from('call_listening_rounds')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (roundsErr) throw new Error(roundsErr.message);

  const rounds = ((roundData ?? []) as ListeningRoundRow[]).map(mapListeningRoundRow);
  if (rounds.length === 0) return { rounds, checksByRound };
  if (isTabHidden()) throw new HiddenTabDeferredError();

  const roundIds = rounds.map((r) => r.id);
  const { data: checkData, error: checksErr } = await untypedSupabase
    .from('call_listening_checks')
    .select('*')
    .in('round_id', roundIds)
    .order('check_index', { ascending: true });

  if (checksErr) throw new Error(checksErr.message);

  for (const row of (checkData ?? []) as ListeningCheckRow[]) {
    const check = mapListeningCheckRow(row);
    const list = checksByRound.get(check.roundId) ?? [];
    list.push(check);
    checksByRound.set(check.roundId, list);
  }
  return { rounds, checksByRound };
}

export async function getListeningRoundByRoot(
  conversationId: string,
  threadRootId: string,
): Promise<{ round: ListeningRound | null; checks: ListeningCheck[] }> {
  if (isTabHidden()) throw new HiddenTabDeferredError();
  const { data: roundData, error: rErr } = await untypedSupabase
    .from('call_listening_rounds')
    .select('*')
    .eq('conversation_id', conversationId)
    .eq('thread_root_id', threadRootId)
    .maybeSingle();
  if (rErr) throw new Error(rErr.message);
  if (!roundData) return { round: null, checks: [] };

  const round = mapListeningRoundRow(roundData as ListeningRoundRow);
  if (isTabHidden()) throw new HiddenTabDeferredError();
  const { data: checksData, error: cErr } = await untypedSupabase
    .from('call_listening_checks')
    .select('*')
    .eq('round_id', round.id)
    .order('check_index', { ascending: true });
  if (cErr) throw new Error(cErr.message);

  return {
    round,
    checks: ((checksData ?? []) as ListeningCheckRow[]).map(mapListeningCheckRow),
  };
}

/**
 * Batch-fetch listening round summaries for a set of point IDs in a conversation
 * (zero N+1 queries, visibility-gated between stages, revealed rounds only).
 */
export async function getPointListeningSummaries(
  conversationId: string,
  pointIds: readonly string[],
): Promise<Record<string, PointListeningSummary[]>> {
  const uniqueIds = Array.from(new Set(pointIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};
  if (isTabHidden()) throw new HiddenTabDeferredError();

  const { data: roundsData, error: rErr } = await untypedSupabase
    .from('call_listening_rounds')
    .select('*')
    .eq('conversation_id', conversationId)
    .in('point_id', uniqueIds)
    .in('status', ['active', 'ended'])
    .order('created_at', { ascending: false });
  if (rErr) throw new Error(rErr.message);

  const rounds = ((roundsData ?? []) as ListeningRoundRow[]).map(mapListeningRoundRow);
  if (rounds.length === 0) return {};
  if (isTabHidden()) throw new HiddenTabDeferredError();

  const roundIds = rounds.map((r) => r.id);
  const { data: checksData, error: cErr } = await untypedSupabase
    .from('call_listening_checks')
    .select('*')
    .in('round_id', roundIds)
    .order('check_index', { ascending: true });
  if (cErr) throw new Error(cErr.message);

  const checksByRound = new Map<string, ListeningCheck[]>();
  for (const row of (checksData ?? []) as ListeningCheckRow[]) {
    const check = mapListeningCheckRow(row);
    const list = checksByRound.get(check.roundId) ?? [];
    list.push(check);
    checksByRound.set(check.roundId, list);
  }

  const out: Record<string, PointListeningSummary[]> = {};
  for (const round of rounds) {
    if (!round.pointId) continue;
    const checks = checksByRound.get(round.id) ?? [];
    const revealed = checks.filter((c) => c.revealedAt !== null);
    if (revealed.length === 0) continue;
    const summary: PointListeningSummary = {
      roundId: round.id,
      threadRootId: round.threadRootId,
      pointId: round.pointId,
      status: round.status,
      speakerId: round.speakerId,
      listenerId: round.listenerId,
      checks: revealed,
      lastVerified: revealed[revealed.length - 1] ?? null,
    };
    const arr = out[round.pointId] ?? [];
    arr.push(summary);
    out[round.pointId] = arr;
  }
  return out;
}

export async function startListeningRound(input: {
  conversationId: string;
  partnerId: string;
  starterRole?: CardSide;
  pointId?: string | null;
}): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_start_round', {
    p_conversation_id: input.conversationId,
    p_partner_id: input.partnerId,
    p_starter_role: input.starterRole ?? 'speaker',
    p_point_id: input.pointId ?? null,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function acceptListeningRound(
  roundId: string,
): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await untypedSupabase.rpc('lg_accept_round', {
    p_round_id: roundId,
  });
  if (error) throw new Error(error.message);
  const payload = data as { round: ListeningRoundRow; check: ListeningCheckRow };
  return {
    round: mapListeningRoundRow(payload.round),
    check: mapListeningCheckRow(payload.check),
  };
}

export async function declineListeningRound(
  roundId: string,
  reason: string,
): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_decline_round', {
    p_round_id: roundId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function cancelListeningRound(roundId: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_cancel_round', {
    p_round_id: roundId,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function flipListeningCard(roundId: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_flip_card', {
    p_round_id: roundId,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function setListeningPaused(
  roundId: string,
  paused: boolean,
): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_set_paused', {
    p_round_id: roundId,
    p_paused: paused,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function ringListeningBell(roundId: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_ring_bell', {
    p_round_id: roundId,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function submitListeningRating(
  roundId: string,
  checkIndex: number,
  rating: number,
): Promise<ListeningCheck> {
  const { data, error } = await untypedSupabase.rpc('lg_submit_rating', {
    p_round_id: roundId,
    p_check_index: checkIndex,
    p_rating: rating,
  });
  if (error) throw new Error(error.message);
  return mapListeningCheckRow(data as ListeningCheckRow);
}

export async function askAgainListeningRound(
  roundId: string,
): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await untypedSupabase.rpc('lg_ask_again', {
    p_round_id: roundId,
  });
  if (error) throw new Error(error.message);
  const payload = data as { round: ListeningRoundRow; check: ListeningCheckRow };
  return {
    round: mapListeningRoundRow(payload.round),
    check: mapListeningCheckRow(payload.check),
  };
}

export async function endListeningRound(
  roundId: string,
  reason: 'ended' | 'left' = 'ended',
): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_end_round', {
    p_round_id: roundId,
    p_reason: reason,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

/**
 * Best-effort cleanup used by the minimized CallBar's Leave button (Codex #4, Opus #2):
 * if the caller is part of an open listening round in this conversation, end it immediately.
 */
export async function endMyOpenListeningRound(conversationId: string): Promise<void> {
  try {
    const { data: userData } = await supabase.auth.getUser();
    const uid = userData.user?.id;
    if (!uid) return;
    const { data } = await untypedSupabase
      .from('call_listening_rounds')
      .select('id, speaker_id, listener_id')
      .eq('conversation_id', conversationId)
      .in('status', ['pending', 'active'])
      .limit(1)
      .maybeSingle();
    const row = data as { id: string; speaker_id: string; listener_id: string } | null;
    if (!row) return;
    if (row.speaker_id === uid || row.listener_id === uid) {
      await endListeningRound(row.id, 'left');
    }
  } catch {
    // Non-blocking fallback; server chat_call_seen sweep trigger also closes the round.
  }
}

type RoundListener = (round: ListeningRound) => void;
type CheckListener = (check: ListeningCheck) => void;

const roundListeners = new Set<RoundListener>();
const checkListeners = new Set<CheckListener>();

export function onListeningRound(fn: RoundListener): () => void {
  roundListeners.add(fn);
  return () => { roundListeners.delete(fn); };
}

export function onListeningCheck(fn: CheckListener): () => void {
  checkListeners.add(fn);
  return () => { checkListeners.delete(fn); };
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
