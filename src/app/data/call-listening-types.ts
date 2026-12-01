/**
 * @file call-listening-types.ts
 * @description P1725: pure types, row mappers, and chat-line parsers for the Listening Game inside event calls.
 */
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

export type CardSide = 'speaker' | 'listener';
export type ListeningRoundStatus = 'pending' | 'active' | 'declined' | 'cancelled' | 'ended';
export type ListeningRoundEndReason = 'ended' | 'declined' | 'cancelled' | 'left' | 'call_ended' | 'opt_out';

export interface ListeningRoundRow {
  id: string;
  call_id: string;
  conversation_id: string;
  event_id: string;
  thread_root_id: string | null;
  point_id: string | null;
  starter_id: string;
  partner_id: string;
  speaker_id: string;
  listener_id: string;
  speaker_card: CardSide;
  listener_card: CardSide;
  status: ListeningRoundStatus;
  decline_reason: string | null;
  paused: boolean;
  paused_by: string | null;
  paused_at: string | null;
  current_check_index: number;
  last_ring_by: string | null;
  last_ring_at: string | null;
  ring_seq: number;
  ended_by: string | null;
  end_reason: ListeningRoundEndReason | null;
  created_at: string;
  accepted_at: string | null;
  ended_at: string | null;
}

export interface ListeningRound {
  id: string;
  callId: string;
  conversationId: string;
  eventId: string;
  threadRootId: string | null;
  pointId: string | null;
  starterId: string;
  partnerId: string;
  speakerId: string;
  listenerId: string;
  speakerCard: CardSide;
  listenerCard: CardSide;
  status: ListeningRoundStatus;
  declineReason: string | null;
  paused: boolean;
  pausedBy: string | null;
  pausedAt: string | null;
  currentCheckIndex: number;
  lastRingBy: string | null;
  lastRingAt: string | null;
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
  roundId: string;
  starterId: string;
  partnerId: string;
  speakerId: string;
  listenerId: string;
  pointId: string | null;
}

export interface PointListeningSummary {
  pointId: string;
  roundId: string;
  threadRootId: string | null;
  speakerId: string;
  listenerId: string;
  status: ListeningRoundStatus;
  checks: ListeningCheck[];
  lastVerified: ListeningCheck | null;
}

export function mapListeningRoundRow(r: ListeningRoundRow): ListeningRound {
  return {
    id: r.id,
    callId: r.call_id,
    conversationId: r.conversation_id,
    eventId: r.event_id,
    threadRootId: r.thread_root_id,
    pointId: r.point_id,
    starterId: r.starter_id,
    partnerId: r.partner_id,
    speakerId: r.speaker_id,
    listenerId: r.listener_id,
    speakerCard: r.speaker_card === 'listener' ? 'listener' : 'speaker',
    listenerCard: r.listener_card === 'speaker' ? 'speaker' : 'listener',
    status: r.status,
    declineReason: r.decline_reason,
    paused: r.paused === true,
    pausedBy: r.paused_by,
    pausedAt: r.paused_at,
    currentCheckIndex: r.current_check_index,
    lastRingBy: r.last_ring_by,
    lastRingAt: r.last_ring_at,
    ringSeq: r.ring_seq ?? 0,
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
    speakerAnswered: c.speaker_answered === true,
    listenerAnswered: c.listener_answered === true,
    speakerRating: c.speaker_rating,
    listenerRating: c.listener_rating,
    verifiedUnderstanding: c.verified_understanding,
    ratingGap: c.rating_gap,
    revealedAt: c.revealed_at,
    createdAt: c.created_at,
  };
}

/** Parse the JSON payload stored on chat_messages rows with system_kind = 'listening_round'. */
export function parseListeningRoundLine(body: string | null | undefined): ListeningRoundLinePayload | null {
  if (!body) return null;
  try {
    const raw = JSON.parse(body) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return null;
    if (
      typeof raw.round_id !== 'string' ||
      typeof raw.starter_id !== 'string' ||
      typeof raw.partner_id !== 'string' ||
      typeof raw.speaker_id !== 'string' ||
      typeof raw.listener_id !== 'string'
    ) {
      return null;
    }
    return {
      roundId: raw.round_id,
      starterId: raw.starter_id,
      partnerId: raw.partner_id,
      speakerId: raw.speaker_id,
      listenerId: raw.listener_id,
      pointId: typeof raw.point_id === 'string' ? raw.point_id : null,
    };
  } catch {
    return null;
  }
}

export function isListeningRoundSystemKind(k: string | null | undefined): boolean {
  return k === 'listening_round';
}

export function listeningRoundPreviewText(
  body: string | null | undefined,
  authorName?: string | null,
  partnerName?: string | null,
): string {
  const parsed = parseListeningRoundLine(body);
  if (!parsed) return 'Listening round';
  if (authorName && partnerName) return LISTENING_GAME_UI.mainChatLine(authorName, partnerName);
  if (authorName) return `${authorName} started a listening round`;
  return 'Listening round';
}

export function getParticipantCardSide(round: ListeningRound | null, userId: string): CardSide | null {
  if (!round || round.status !== 'active') return null;
  if (round.speakerId === userId) return round.speakerCard;
  if (round.listenerId === userId) return round.listenerCard;
  return null;
}

export function isInRoundPair(round: ListeningRound | null, userId: string | null): boolean {
  if (!round || !userId) return false;
  return round.speakerId === userId || round.listenerId === userId;
}
