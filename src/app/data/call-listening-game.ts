/**
 * @file call-listening-game.ts
 * @description P1725 (2026-12-02 redesign): Supabase queries, SECURITY DEFINER RPCs,
 * and chat-channel event bus for the Listening Game inside event calls.
 */
import { supabase } from '@/lib/supabase';
import {
  mapListeningCheckRow,
  mapListeningRoundRow,
  type ListeningCheck,
  type ListeningCheckRow,
  type ListeningRound,
  type ListeningRoundRow,
  type PointListeningSummary,
} from './call-listening-types';

export * from './call-listening-types';
export { listCanvasRoundPoints } from './call-listening-canvas';
export { getListeningDeclineReason, getRoundTopicPreview, getTopicPreview, listEligibleRoundTopics } from './call-listening-topics';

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
const untypedSupabase = supabase as unknown as ListeningDbClient;

export async function getEventOptedInUserIds(eventId: string): Promise<Set<string>> {
  const { data, error } = await untypedSupabase.rpc('lg_get_opted_in_users', { p_event_id: eventId });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { user_id: string }[];
  return new Set(rows.map((r) => r.user_id).filter(Boolean));
}

const isTabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

export class HiddenTabDeferredError extends Error {
  constructor() {
    super('deferred while tab is hidden');
    this.name = 'HiddenTabDeferredError';
  }
}

export function isHiddenTabDeferredError(err: unknown): boolean {
  return err instanceof HiddenTabDeferredError;
}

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
      speakerSlider: round.speakerSlider,
      listenerSlider: round.listenerSlider,
      verified10At: round.verified10At,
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
  /** P1857: null is a one-tap request; the Speaker answers after the yes, like the Listener. */
  speakerRating: number | null;
  pointId?: string | null;
  storyId?: string | null;
  /** P1779: the canvas a picked point came from; the server checks both players can open it. */
  canvasId?: string | null;
}): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await untypedSupabase.rpc('lg_start_round', {
    p_conversation_id: input.conversationId,
    p_partner_id: input.partnerId,
    p_speaker_rating: input.speakerRating === null ? null : Math.round(input.speakerRating),
    p_point_id: input.pointId ?? null,
    p_story_id: input.storyId ?? null,
    p_canvas_id: input.pointId ? input.canvasId ?? null : null,
  });
  if (error) throw new Error(error.message);
  const payload = data as { round: ListeningRoundRow; check: ListeningCheckRow };
  return { round: mapListeningRoundRow(payload.round), check: mapListeningCheckRow(payload.check) };
}

export async function acceptListeningRound(roundId: string): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await untypedSupabase.rpc('lg_accept_round', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  const payload = data as { round: ListeningRoundRow; check: ListeningCheckRow };
  return { round: mapListeningRoundRow(payload.round), check: mapListeningCheckRow(payload.check) };
}

export async function declineListeningRound(roundId: string, reason: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_decline_round', { p_round_id: roundId, p_reason: reason });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function cancelListeningRound(roundId: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_cancel_round', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function ringListeningBell(roundId: string): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_ring_bell', { p_round_id: roundId });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function submitListeningRating(
  roundId: string,
  checkIndex: number,
  rating: number,
): Promise<{ round: ListeningRound; check: ListeningCheck }> {
  const { data, error } = await untypedSupabase.rpc('lg_submit_rating', {
    p_round_id: roundId,
    p_check_index: checkIndex,
    p_rating: Math.round(rating),
  });
  if (error) throw new Error(error.message);
  const payload = data as { round: ListeningRoundRow; check: ListeningCheckRow };
  return { round: mapListeningRoundRow(payload.round), check: mapListeningCheckRow(payload.check) };
}

export type RoundBadgeReason = 'no_position' | 'disagrees' | 'already_earned' | 'none';

const ROUND_BADGE_REASONS: readonly string[] = ['no_position', 'disagrees', 'already_earned', 'none'];

export interface RoundBadge {
  earned: boolean;
  count: number;
  /** Why no badge at 10/10, as the server decided; null before 10/10 or for a code this client does not know. */
  reason: RoundBadgeReason | null;
  /** The understanding point, for the Listener only and only with no_position or disagrees. */
  pointId: string | null;
}

/** P1778: the badge a round earned, for its Speaker or Listener (null for anyone else). A failed read returns null:
 *  the 10/10 view must never break over a badge line. */
export async function getRoundBadge(roundId: string): Promise<RoundBadge | null> {
  try {
    const { data, error } = await untypedSupabase.rpc('lg_get_round_badge', { p_round_id: roundId });
    if (error) throw new Error(error.message);
    if (data === null || typeof data !== 'object') return null;
    const badge = data as { earned?: unknown; count?: unknown; reason?: unknown; point_id?: unknown };
    return {
      earned: badge.earned === true,
      count: typeof badge.count === 'number' ? badge.count : 0,
      reason: typeof badge.reason === 'string' && ROUND_BADGE_REASONS.includes(badge.reason) ? (badge.reason as RoundBadgeReason) : null,
      pointId: typeof badge.point_id === 'string' ? badge.point_id : null,
    };
  } catch (err) {
    console.error('[call-listening-game] Failed to read round badge:', err);
    return null;
  }
}

export async function updateListeningSlider(roundId: string, value: number): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_update_slider', {
    p_round_id: roundId,
    p_value: Math.round(value),
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

export async function endListeningRound(
  roundId: string,
  reason: 'ended' | 'left' = 'ended',
  finalSlider?: number | null,
): Promise<ListeningRound> {
  const { data, error } = await untypedSupabase.rpc('lg_end_round', {
    p_round_id: roundId,
    p_reason: reason,
    p_final_slider: typeof finalSlider === 'number' ? Math.round(finalSlider) : null,
  });
  if (error) throw new Error(error.message);
  return mapListeningRoundRow(data as ListeningRoundRow);
}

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
    if (row && (row.speaker_id === uid || row.listener_id === uid)) {
      await endListeningRound(row.id, 'left', null);
    }
  } catch {
    // Non-blocking fallback; server chat_call_seen trigger also closes the round.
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
