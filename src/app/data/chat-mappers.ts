/**
 * P1512: Clarity Chat — row types and the pure row-to-domain mappers.
 *
 * Kept free of the Supabase client so it can be unit-tested without environment variables.
 * The service (chat-service.ts) is the only caller that touches the network.
 */

import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { displaySystemBody, sessionRootOf, type SessionRoot } from './session-thread-title';
import { mediaListText } from './chat-media-limits';
import { mapMentions, type ChatMention, type UnseenMention } from './chat-mentions';
import { DELETED_USER_NAME,mapForwardSnapshot, type ChatKind, type ChatSystemKind, type ForwardSnapshot } from './chat-snapshot';

export { DELETED_USER_NAME, mapForwardSnapshot };
export type { ChatMention, UnseenMention };
export type { ChatKind, ChatSystemKind, ForwardSnapshot, ForwardThreadEntry } from './chat-snapshot';

/** 'agent': the mirror's own reply (P1520), always in its owner's mirror, with no human author. */
export type ChatMessageKind = 'message' | 'forward' | 'clarify' | 'agent';
/** 'canvas' / 'letter' (P1545): a shared artifact. 'canvas_version' (P1536): a version of the owner's canvas, in their own mirror: the draft thread's first row. */
export type ChatAttachmentKind = 'point' | 'story' | 'canvas' | 'letter' | 'canvas_version';

/** Shown instead of a removed message body. */
export let DELETED_MESSAGE_TEXT = follow(() => t`Message deleted`, (words) => { DELETED_MESSAGE_TEXT = words; });

export interface ChatMessage {
  id: string;
  conversationId: string;
  /** NULL once the author's account is erased. */
  authorId: string | null;
  /** NULL when deleted or when the message is an attachment / bare forward. */
  body: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  isDeleted: boolean;
  replyToId: string | null;
  threadRootId: string | null;
  forwardedFromMessageId: string | null;
  /** Who wrote the original of a forward or clarify; NULL once that account is erased (and for a plain message). */
  forwardAuthorId: string | null;
  forwardSnapshot: ForwardSnapshot | null;
  kind: ChatMessageKind;
  attachmentKind: ChatAttachmentKind | null;
  attachmentId: string | null;
  /** The sender's idempotency key; lets the sender match the Realtime echo to its pending message. */
  clientId?: string | null;
  /**
   * P1520: set on a row in the owner's mirror that belongs to a channel — a private @mirror ask made
   * there, or the mirror's answer to it. Only the owner can ever read such a row.
   */
  contextConversationId?: string | null;
  /** P1576: set on a voice note (human chats and threads only); null / absent on every other message. */
  audio?: ChatAudio | null;
  /** P1592: a line the server transcribed from speech. Rendered under a "Transcription" label, in italics. */
  isTranscription?: boolean;
  /** P1592: a system post (no author): rendered as its body, a title, alone. */
  systemKind?: ChatSystemKind | null;
  /** P1624: the session (P1908: or the breakout room) this root stands for, kept apart from `body`, which is already the
   *  formatted title. */
  sessionRoot?: SessionRoot | null;
  /** P1536 S4: the canvas boxes an owner tagged this message with ("Add to chat"); null on every other message. */
  boxRefs?: string[] | null;
  /** P1813: the photos of a media message (id and size only; the images come from the `view` mode); null / absent otherwise. */
  media?: ChatMediaItem[] | null;
  /** P1521: the people tagged in `body`, in text order; null / absent when nobody is. */
  mentions?: ChatMention[] | null;
  /** P1946: its author's newest call request in this chat: the other person sees a Call button. Set only by the server. */
  callRequest?: boolean;
}

/** P1813: one photo of a message. The id is the media id the server signs a URL for. */
export interface ChatMediaItem {
  id: string;
  width: number;
  height: number;
}

export type ChatTranscriptStatus = 'pending' | 'done' | 'failed';

/**
 * P1576: what a client may know about a voice note. The storage path is server-only and never
 * appears here; playback goes through getVoicePlaybackUrl.
 */
export interface ChatAudio {
  durationMs: number;
  /** NULL until transcribed, and after a failure. '' is a legitimate transcript (a silent clip). */
  transcript: string | null;
  transcriptStatus: ChatTranscriptStatus;
  /** false once the 30-day retention removed the audio: the bubble reads "Audio expired" and keeps the transcript. */
  hasAudio: boolean;
  /** 50 loudness values 0..100 drawn as the bubble's bars; NULL on notes made before waveforms existed. */
  audioWaveform: number[] | null;
}

export interface ChatSummary {
  conversationId: string;
  kind: ChatKind;
  /** Mirror rename; NULL for every other kind. */
  title: string | null;
  /** dm: the other person. other.id is NULL when that account was erased. */
  other: { id: string | null; name: string; slug: string | null; avatarUrl: string | null; avatarColor: string | null } | null;
  org: { id: string; slug: string; name: string } | null;
  event: { id: string; slug: string; title: string; datetime: string } | null;
  /** mirror: first name of the owner, for "<Name> · <First>'s mirror". */
  ownerFirstName: string | null;
  lastMessage: {
    id: string;
    authorId: string | null;
    authorName: string | null;
    /** Already "Message deleted" for a removed message. */
    body: string | null;
    kind: ChatMessageKind;
    isDeleted: boolean;
    createdAt: string;
    /** P1592: the preview of a system post is its title alone; a transcription is a transcription. */
    isTranscription?: boolean;
    systemKind?: ChatSystemKind | null;
  } | null;
  unreadCount: number;
  manualUnread: boolean;
  archived: boolean;
  lastReadAt: string | null;
  isPartner: boolean;
  /** When this person joined the channel (join / RSVP time); NULL for dm and mirror. Unread counts from here; reading
   *  covers the whole history (P1817). */
  membersSince: string | null;
  /** False in a 1:1 once either side blocked the other (or the other account is gone). Never says who. */
  canSend: boolean;
  /** True when the signed-in user blocked the other person in this 1:1 (offer Unblock). */
  blockedByMe: boolean;
  /** P1521: tags of the signed-in person in this chat they have not seen, oldest first; absent when there are none. */
  unseenMentions?: UnseenMention[];
}

export interface ChatMemberState {
  conversationId: string;
  profileId: string;
  lastReadAt: string | null;
  manualUnread: boolean;
  archived: boolean;
}

export interface ChatPerson {
  id: string;
  name: string;
  slug: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  /** Why the caller may message them: "Clarity Partner", a group name or an event title. */
  shared: string;
  /** Existing 1:1 with this person, if any. */
  dmConversationId: string | null;
}

export interface ChatBlock {
  blockedId: string;
  name: string;
  slug: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  createdAt: string;
}

export interface ChatSearchHit {
  messageId: string;
  conversationId: string;
  authorId: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface ChatConversation {
  id: string;
  kind: ChatKind;
  orgId: string | null;
  eventId: string | null;
  ownerId: string | null;
  dmUserA: string | null;
  dmUserB: string | null;
  title: string | null;
  createdAt: string;
  lastMessageAt: string | null;
}

// ---------------------------------------------------------------------------
// Raw rows, as PostgREST returns them
// ---------------------------------------------------------------------------
export interface ChatMessageRow {
  id: string;
  conversation_id: string;
  author_id: string | null;
  body: string | null;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  reply_to_id: string | null;
  thread_root_id: string | null;
  forwarded_from_message_id: string | null;
  forward_author_id?: string | null;
  forward_snapshot: Record<string, unknown> | null;
  kind: ChatMessageKind;
  attachment_kind: ChatAttachmentKind | null;
  attachment_id: string | null;
  client_id?: string | null;
  context_conversation_id?: string | null;
  audio_duration_ms?: number | null;
  audio_expired_at?: string | null;
  transcript?: string | null;
  transcript_status?: ChatTranscriptStatus | null;
  audio_waveform?: number[] | null;
  is_transcription?: boolean | null;
  system_kind?: ChatSystemKind | null;
  box_refs?: string[] | null;
  /** P1813: null or [{id, w, h}] (1 to 10); anything else is read as no media. */
  media?: unknown;
  /** P1521: jsonb [{id, name, at}]; written only by the database. */
  mentions?: unknown;
  /** P1946: written only by request_chat_call. Kept on a deleted row (the 7 days run on). */
  call_request?: boolean | null;
}

export interface ChatSummaryRow {
  conversation_id: string;
  kind: ChatKind;
  title: string | null;
  other_id: string | null;
  other_name: string | null;
  other_slug: string | null;
  other_avatar_url: string | null;
  other_avatar_color: string | null;
  other_deleted: boolean;
  org_id: string | null;
  org_slug: string | null;
  org_name: string | null;
  event_id: string | null;
  event_slug: string | null;
  event_title: string | null;
  event_datetime: string | null;
  owner_first_name: string | null;
  last_message_id: string | null;
  last_author_id: string | null;
  last_author_name: string | null;
  last_body: string | null;
  last_message_kind: ChatMessageKind | null;
  last_message_deleted: boolean | null;
  last_message_at: string | null;
  last_system_kind?: ChatSystemKind | null;
  last_is_transcription?: boolean | null;
  unread_count: number;
  manual_unread: boolean;
  archived: boolean;
  last_read_at: string | null;
  is_partner: boolean;
  members_since: string | null;
  can_send: boolean;
  blocked_by_me: boolean;
}

export interface ChatMemberStateRow {
  conversation_id: string;
  profile_id: string;
  last_read_at: string | null;
  manual_unread: boolean;
  archived: boolean;
}

export interface ChatConversationRow {
  id: string;
  kind: ChatKind;
  org_id: string | null;
  event_id: string | null;
  owner_id: string | null;
  dm_user_a: string | null;
  dm_user_b: string | null;
  title: string | null;
  created_at: string;
  last_message_at: string | null;
}

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------
function mapAudio(row: ChatMessageRow): ChatAudio | null {
  if (row.audio_duration_ms == null || row.deleted_at !== null) return null;
  return {
    durationMs: row.audio_duration_ms,
    transcript: row.transcript ?? null,
    transcriptStatus: row.transcript_status ?? 'pending',
    hasAudio: !row.audio_expired_at,
    audioWaveform: Array.isArray(row.audio_waveform) ? row.audio_waveform : null,
  };
}

/** A malformed `media` value (not an array, or any item without id / w / h) reads as no media rather than a half-drawn grid. */
function mapMedia(raw: unknown): ChatMediaItem[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const items: ChatMediaItem[] = [];
  for (const r of raw as Array<{ id?: unknown; w?: unknown; h?: unknown } | null>) {
    if (!r || typeof r.id !== 'string' || typeof r.w !== 'number' || typeof r.h !== 'number') return null;
    items.push({ id: r.id, width: r.w, height: r.h });
  }
  return items;
}

export function mapMessageRow(row: ChatMessageRow): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    authorId: row.author_id,
    body: displaySystemBody(row.body, row.system_kind, row.created_at),
    createdAt: row.created_at,
    editedAt: row.edited_at,
    deletedAt: row.deleted_at,
    isDeleted: row.deleted_at !== null,
    replyToId: row.reply_to_id,
    threadRootId: row.thread_root_id,
    forwardedFromMessageId: row.forwarded_from_message_id,
    forwardAuthorId: row.forward_author_id ?? null,
    forwardSnapshot: mapForwardSnapshot(row.forward_snapshot),
    kind: row.kind,
    attachmentKind: row.attachment_kind,
    attachmentId: row.attachment_id,
    clientId: row.client_id ?? null,
    contextConversationId: row.context_conversation_id ?? null,
    audio: mapAudio(row),
    isTranscription: row.is_transcription === true,
    systemKind: row.system_kind ?? null,
    sessionRoot: sessionRootOf(row.body, row.system_kind, row.created_at),
    boxRefs: row.box_refs?.length ? row.box_refs : null,
    media: row.deleted_at === null ? mapMedia(row.media) : null,
    mentions: row.deleted_at === null ? mapMentions(row.mentions) : null,
    ...(row.call_request === true && row.deleted_at === null ? { callRequest: true } : {}),
  };
}

export function mapSummaryRow(row: ChatSummaryRow): ChatSummary {
  const hasOther = row.kind === 'dm';
  return {
    conversationId: row.conversation_id,
    kind: row.kind,
    title: row.title,
    other: hasOther
      ? {
          id: row.other_id,
          name: row.other_deleted || !row.other_name ? DELETED_USER_NAME : row.other_name,
          slug: row.other_slug,
          avatarUrl: row.other_avatar_url,
          avatarColor: row.other_avatar_color,
        }
      : null,
    org: row.org_id && row.org_slug ? { id: row.org_id, slug: row.org_slug, name: row.org_name ?? row.org_slug } : null,
    event:
      row.event_id && row.event_slug && row.event_datetime
        ? { id: row.event_id, slug: row.event_slug, title: row.event_title ?? row.event_slug, datetime: row.event_datetime }
        : null,
    ownerFirstName: row.owner_first_name,
    lastMessage: row.last_message_id
      ? {
          id: row.last_message_id,
          authorId: row.last_author_id,
          authorName: row.last_author_name,
          body: displaySystemBody(row.last_body, row.last_system_kind, row.last_message_at),
          kind: row.last_message_kind ?? 'message',
          isDeleted: row.last_message_deleted === true,
          createdAt: row.last_message_at ?? '',
          isTranscription: row.last_is_transcription === true,
          systemKind: row.last_system_kind ?? null,
        }
      : null,
    unreadCount: row.unread_count,
    manualUnread: row.manual_unread,
    archived: row.archived,
    lastReadAt: row.last_read_at,
    isPartner: row.is_partner,
    membersSince: row.members_since,
    canSend: row.can_send,
    blockedByMe: row.blocked_by_me,
  };
}

export function mapMemberStateRow(row: ChatMemberStateRow): ChatMemberState {
  return {
    conversationId: row.conversation_id,
    profileId: row.profile_id,
    lastReadAt: row.last_read_at,
    manualUnread: row.manual_unread,
    archived: row.archived,
  };
}

export function mapConversationRow(row: ChatConversationRow): ChatConversation {
  return {
    id: row.id,
    kind: row.kind,
    orgId: row.org_id,
    eventId: row.event_id,
    ownerId: row.owner_id,
    dmUserA: row.dm_user_a,
    dmUserB: row.dm_user_b,
    title: row.title,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
  };
}

/** Position in a conversation's message order: (createdAt, id), newest last. */
export interface ChatCursor {
  createdAt: string;
  id: string;
}

export function messageCursor(message: Pick<ChatMessage, 'createdAt' | 'id'>): ChatCursor {
  return { createdAt: message.createdAt, id: message.id };
}

/**
 * PostgREST `or` filter selecting messages strictly BEFORE a cursor in (created_at, id) order, so
 * rows that share a timestamp are neither skipped nor repeated when paging backwards. A bare string
 * is treated as a timestamp only (the original behaviour; ties at that instant are skipped).
 * Values are quoted: timestamps carry ':' and '+'.
 */
export function keysetBeforeFilter(before: string | ChatCursor): string {
  if (typeof before === 'string') return `created_at.lt."${before}"`;
  return `created_at.lt."${before.createdAt}",and(created_at.eq."${before.createdAt}",id.lt."${before.id}")`;
}

/** A chat shows as unread when it has unread messages, the user marked it unread by hand, or somebody tagged them (P1521). */
export function isChatUnread(chat: Pick<ChatSummary, 'unreadCount' | 'manualUnread' | 'unseenMentions'>): boolean {
  return chat.unreadCount > 0 || chat.manualUnread || !!chat.unseenMentions?.length;
}

/** The text the chat list shows for a message: its body, "Message deleted", or "Voice message" for a voice note. */
export function listBody(m: Pick<ChatMessage, 'isDeleted' | 'body' | 'audio' | 'media'>): string | null {
  if (m.isDeleted) return DELETED_MESSAGE_TEXT;
  if (m.audio) return t`Voice message`;
  // P1813: a photo message with no caption reads "Photo" / "N photos"; a caption wins.
  if (m.media?.length && !m.body) return mediaListText(m.media.length);
  return m.body;
}

/** One line for a chat-list row. */
export function previewText(chat: Pick<ChatSummary, 'lastMessage'>): string {
  const last = chat.lastMessage;
  if (!last) return '';
  if (last.isDeleted) return DELETED_MESSAGE_TEXT;
  if (last.body) return last.body;
  if (last.kind === 'forward') return t`Forwarded message`;
  if (last.kind === 'clarify') return t`Clarify`;
  return t`Attachment`;
}

/** Escapes a user query for a Postgres ILIKE pattern the RPCs build themselves (client-side filter). */
export function normaliseQuery(q: string): string {
  return q.trim().toLowerCase();
}
