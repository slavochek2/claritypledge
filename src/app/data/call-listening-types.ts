/**
 * @file call-listening-types.ts
 * @description P1725 (2026-12-02 redesign): pure types, row mappers, monotonic merge helpers,
 * coherent round+check snapshot helpers, and chat-line parsers for the Listening Game.
 */
import type { PositionType } from '@/app/types';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export type CardSide = 'speaker' | 'listener';
export type ListeningRoundStatus = 'pending' | 'active' | 'declined' | 'cancelled' | 'ended';
export type ListeningRoundEndReason = 'ended' | 'declined' | 'cancelled' | 'left' | 'call_ended' | 'opt_out' | 'blocked';

export interface ListeningRoundRow {
  id: string;
  call_id: string | null;
  conversation_id: string;
  /** P1776: null outside event chats. */
  event_id: string | null;
  thread_root_id: string | null;
  point_id: string | null;
  story_id?: string | null;
  starter_id: string;
  partner_id: string;
  speaker_id: string;
  listener_id: string;
  speaker_card: CardSide;
  listener_card: CardSide;
  status: ListeningRoundStatus;
  current_check_index: number;
  speaker_slider?: number | null;
  listener_slider?: number | null;
  verified_10_at?: string | null;
  badge_agreed_at?: string | null;
  last_ring_by: string | null;
  last_ring_at: string | null;
  state_version?: number;
  ring_seq: number;
  ended_by: string | null;
  end_reason: ListeningRoundEndReason | null;
  created_at: string;
  accepted_at: string | null;
  ended_at: string | null;
}

export interface ListeningRound {
  id: string;
  callId: string | null;
  conversationId: string;
  /** P1776: null in one-on-one and group chats. */
  eventId: string | null;
  threadRootId: string | null;
  pointId: string | null;
  storyId: string | null;
  starterId: string;
  partnerId: string;
  speakerId: string;
  listenerId: string;
  speakerCard: CardSide;
  listenerCard: CardSide;
  status: ListeningRoundStatus;
  currentCheckIndex: number;
  speakerSlider: number | null;
  listenerSlider: number | null;
  verified10At: string | null;
  /** P1778: set by the server when the Listener's agreement at 10/10 earned the badge; a change means "read the badge again". */
  badgeAgreedAt: string | null;
  lastRingBy: string | null;
  lastRingAt: string | null;
  stateVersion: number;
  ringSeq: number;
  endedBy: string | null;
  endReason: ListeningRoundEndReason | null;
  createdAt: string;
  acceptedAt: string | null;
  endedAt: string | null;
}

export interface ListeningCheckRow {
  id: string;
  round_id: string;
  conversation_id: string;
  check_index: number;
  asked_by: string;
  speaker_id: string;
  listener_id: string;
  speaker_answered: boolean;
  listener_answered: boolean;
  speaker_rating: number | null;
  listener_rating: number | null;
  verified_understanding: number | null;
  rating_gap: number | null;
  revealed_at: string | null;
  created_at: string;
}

export interface ListeningCheck {
  id: string;
  roundId: string;
  conversationId: string;
  checkIndex: number;
  askedBy: string;
  speakerId: string;
  listenerId: string;
  speakerAnswered: boolean;
  listenerAnswered: boolean;
  speakerRating: number | null;
  listenerRating: number | null;
  verifiedUnderstanding: number | null;
  ratingGap: number | null;
  revealedAt: string | null;
  createdAt: string;
}

export interface ListeningRoundLinePayload {
  v: 1;
  roundId: string;
  starterId: string;
  partnerId: string;
  speakerId: string;
  listenerId: string;
  pointId: string | null;
  storyId: string | null;
}

export interface PointListeningSummary {
  roundId: string;
  threadRootId: string | null;
  pointId: string;
  status: ListeningRoundStatus;
  speakerId: string;
  listenerId: string;
  checks: ListeningCheck[];
  lastVerified: ListeningCheck | null;
  speakerSlider: number | null;
  listenerSlider: number | null;
  verified10At: string | null;
}

export interface EligibleRoundTopic {
  kind: 'point' | 'story';
  id: string;
  label: string;
  /** D64: a story's whole text (label is its first 120 characters), read only by the picker's search, never shown. */
  text?: string;
  /** P1772: a point's visibility; a public point shows as its full card once picked, a private one as one line. */
  visibility?: 'public' | 'private';
  /** Its hashtags and system tags (st1..st9, understanding), so the picker's search finds a station by "st1". */
  tags?: string[];
  /** P1779: set when the point comes from a Clarity Canvas both players can open. */
  canvas?: CanvasTopicSource;
  /** P1779: whether you hold a position on it (a round needs one); only set for canvas points. */
  hasPosition?: boolean;
  /** P1779 review: your own position on a canvas point, for the canvas card's lit button. */
  myPosition?: PositionType | null;
}

export interface CanvasTopicSource {
  id: string;
  /** The canvas's address name, for the checked position write (canvas_set_position). */
  name: string;
  title: string;
  ownerId: string;
  ownerName: string;
  /** The box tag (`canvas:<box>`). */
  box: string;
  /** The owner's profile handle, for the link to the canvas page. */
  ownerSlug?: string;
  /** The published version the point is listed from (its address name and its number, "v2"). */
  versionName?: string;
  versionSeq?: number;
}

export function mapListeningRoundRow(r: ListeningRoundRow): ListeningRound {
  return {
    id: r.id,
    callId: r.call_id,
    conversationId: r.conversation_id,
    eventId: r.event_id,
    threadRootId: r.thread_root_id,
    pointId: r.point_id,
    storyId: r.story_id ?? null,
    starterId: r.starter_id,
    partnerId: r.partner_id,
    speakerId: r.speaker_id,
    listenerId: r.listener_id,
    speakerCard: r.speaker_card,
    listenerCard: r.listener_card,
    status: r.status,
    currentCheckIndex: r.current_check_index ?? 1,
    speakerSlider: typeof r.speaker_slider === 'number' ? r.speaker_slider : null,
    listenerSlider: typeof r.listener_slider === 'number' ? r.listener_slider : null,
    verified10At: r.verified_10_at ?? null,
    badgeAgreedAt: r.badge_agreed_at ?? null,
    lastRingBy: r.last_ring_by,
    lastRingAt: r.last_ring_at,
    ringSeq: r.ring_seq ?? 0,
    stateVersion: r.state_version ?? 0,
    endedBy: r.ended_by,
    endReason: r.end_reason,
    createdAt: r.created_at,
    acceptedAt: r.accepted_at,
    endedAt: r.ended_at,
  };
}

export function mapListeningCheckRow(c: ListeningCheckRow): ListeningCheck {
  return {
    id: c.id,
    roundId: c.round_id,
    conversationId: c.conversation_id,
    checkIndex: c.check_index,
    askedBy: c.asked_by,
    speakerId: c.speaker_id,
    listenerId: c.listener_id,
    speakerAnswered: Boolean(c.speaker_answered),
    listenerAnswered: Boolean(c.listener_answered),
    speakerRating: c.speaker_rating,
    listenerRating: c.listener_rating,
    verifiedUnderstanding: c.verified_understanding,
    ratingGap: c.rating_gap,
    revealedAt: c.revealed_at,
    createdAt: c.created_at,
  };
}

const ROUND_STATUS_RANK: Record<ListeningRoundStatus, number> = {
  pending: 0,
  active: 1,
  declined: 2,
  cancelled: 2,
  ended: 2,
};

/**
 * Monotonic merge for a single ListeningRound: never lets an older HTTP snapshot or
 * delayed response regress a terminal status, a higher stateVersion, or a newer ringSeq.
 */
export function mergeListeningRound(prev: ListeningRound | undefined, incoming: ListeningRound): ListeningRound {
  if (!prev) return incoming;
  const prevRank = ROUND_STATUS_RANK[prev.status];
  const nextRank = ROUND_STATUS_RANK[incoming.status];
  if (prevRank > nextRank) return prev;
  const prevVer = prev.stateVersion ?? 0;
  const nextVer = incoming.stateVersion ?? 0;
  if (prevRank === nextRank && prevVer > nextVer) return prev;
  if (prevRank === 2 && nextRank === 2 && prevVer >= nextVer) return prev;
  if (prevRank === nextRank && prev.ringSeq > incoming.ringSeq) {
    return {
      ...incoming,
      ringSeq: prev.ringSeq,
      lastRingBy: prev.lastRingBy,
      lastRingAt: prev.lastRingAt,
    };
  }
  return incoming;
}

/**
 * Monotonic merge for a single ListeningCheck: never lets a delayed pre-reveal RPC response
 * overwrite a revealed check or regress answered flags back to false.
 */
export function mergeListeningCheck(prev: ListeningCheck | undefined, incoming: ListeningCheck): ListeningCheck {
  if (!prev) return incoming;
  if (prev.revealedAt !== null && incoming.revealedAt === null) return prev;
  if (prev.revealedAt === null && incoming.revealedAt === null) {
    return {
      ...incoming,
      speakerAnswered: prev.speakerAnswered || incoming.speakerAnswered,
      listenerAnswered: prev.listenerAnswered || incoming.listenerAnswered,
    };
  }
  return incoming;
}

export function upsertListeningRound(list: ListeningRound[], incoming: ListeningRound): ListeningRound[] {
  const idx = list.findIndex((r) => r.id === incoming.id);
  if (idx === -1) return [incoming, ...list];
  const merged = mergeListeningRound(list[idx], incoming);
  if (merged === list[idx]) return list;
  return list.map((r, i) => (i === idx ? merged : r));
}

export function isRoundUpdateApplied(prev: ListeningRound | undefined, incoming: ListeningRound): boolean {
  if (!prev) return true;
  return mergeListeningRound(prev, incoming) !== prev;
}

export function upsertListeningCheck(list: ListeningCheck[], incoming: ListeningCheck): ListeningCheck[] {
  const idx = list.findIndex((c) => c.id === incoming.id || c.checkIndex === incoming.checkIndex);
  if (idx === -1) return [...list, incoming].sort((a, b) => a.checkIndex - b.checkIndex);
  const merged = mergeListeningCheck(list[idx], incoming);
  if (merged === list[idx]) return list;
  return list.map((c, i) => (i === idx ? merged : c)).sort((a, b) => a.checkIndex - b.checkIndex);
}

export function isListeningRoundSystemKind(kind: string | null | undefined): boolean {
  return kind === 'listening_round';
}

/** P1774: the line of a round that was cancelled, declined or stopped before its reveal. The server removes it; nobody deleted a message. */
export function isRemovedRoundLine(m: { isDeleted: boolean; systemKind?: string | null }): boolean {
  return m.isDeleted && isListeningRoundSystemKind(m.systemKind);
}

export function parseListeningRoundLine(body: string | null | undefined): ListeningRoundLinePayload | null {
  if (!body) return null;
  try {
    const o = JSON.parse(body) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const str = (a: unknown, b?: unknown) => (typeof a === 'string' ? a : typeof b === 'string' ? b : null);
    const roundId = str(o.round_id, o.roundId);
    const starterId = str(o.starter_id, o.starterId);
    const partnerId = str(o.partner_id, o.partnerId);
    if (!roundId || !starterId || !partnerId) return null;
    const speakerId = str(o.speaker_id, o.speakerId) ?? starterId;
    const listenerId = str(o.listener_id, o.listenerId) ?? partnerId;
    const pointId = str(o.point_id, o.pointId);
    const storyId = str(o.story_id, o.storyId);
    return { v: 1, roundId, starterId, partnerId, speakerId, listenerId, pointId, storyId };
  } catch {
    return null;
  }
}

export function listeningRoundPreviewText(
  body: string | null | undefined,
  starterName?: string | null,
  partnerName?: string | null,
): string {
  const parsed = parseListeningRoundLine(body);
  if (!parsed) return LISTENING_GAME_UI.roundThreadTitle;
  const s = starterName?.trim() || 'Someone';
  if (partnerName?.trim()) return LISTENING_GAME_UI.mainChatLine(s, partnerName.trim());
  return `${s} started a listening round`;
}

/**
 * Fixed-role card side resolution (2026-12-02 redesign):
 * - Pending: ONLY Speaker's card is UP ('speaker'); Listener stays down/pulsing until they accept.
 * - Active: Speaker is 'speaker', Listener is 'listener' (two SPEAKER cards structurally impossible).
 */
export function getParticipantCardSide(round: ListeningRound | null, userId: string): CardSide | null {
  if (!round) return null;
  if (round.status === 'active') {
    if (round.speakerId === userId) return 'speaker';
    if (round.listenerId === userId) return 'listener';
    return null;
  }
  if (round.status === 'pending' && round.speakerId === userId) {
    return 'speaker';
  }
  return null;
}

/** Coherent reveal snapshot check (prevents out-of-order Realtime flicker on active rounds while preserving legacy ended rounds). */
export function isRoundCheckRevealed(round: ListeningRound | null, checks: readonly ListeningCheck[]): boolean {
  if (!round) return false;
  const check1 = checks.find((c) => c.checkIndex === 1) ?? null;
  if (!check1 || check1.revealedAt === null) return false;
  if (round.status === 'active') {
    return round.speakerSlider !== null && round.listenerSlider !== null;
  }
  return check1.speakerRating !== null && check1.listenerRating !== null;
}

export function isInRoundPair(round: ListeningRound | null, userId: string | null): boolean {
  if (!round || !userId) return false;
  return round.speakerId === userId || round.listenerId === userId;
}
