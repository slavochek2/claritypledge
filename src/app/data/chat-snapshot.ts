/**
 * @file chat-snapshot.ts
 * @description P1512 / P1592: the copy a forward or a clarify keeps (author name, words, and for a
 * clarify the thread it sat in), and the two marks it now carries: whether the source was a
 * transcription, and whether it was a system post (a round thread's title, shown alone).
 * Split out of chat-mappers.ts, which re-exports all of it.
 */

import { follow, isSameLine } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { displaySystemBody } from './session-thread-title';
import type { ClarifyStartKind } from './clarify-story-types';

/** The kinds this build can render; the type derives from it so the two cannot drift. A migration may add a
 *  kind before its frontend ships, and getMyChats drops it (P1824). */
export const KNOWN_CHAT_KINDS = ['dm', 'group', 'event', 'mirror', 'circle'] as const; // P1748: circle = a meeting chat made by people
export type ChatKind = (typeof KNOWN_CHAT_KINDS)[number];

/** Shown for an author that no longer exists (account erased). */
export let DELETED_USER_NAME = follow(() => t`Deleted user`, (words) => { DELETED_USER_NAME = words; });
/** An erased person carries the server's English name, or our own word for a missing one. */
export const isDeletedUserName = (name: string) => name === 'Deleted user' || isSameLine(name, DELETED_USER_NAME);
/** A copy's author as shown now: the word for an erased person follows the language, a name stays as it is. */
export const shownAuthorName = (name: string) => (isDeletedUserName(name) ? DELETED_USER_NAME : name);

/** P1592: the title-only root of a thread the server opens: a round table's thread, or the event's "Outside rounds" thread. */
export type ChatSystemKind = 'round_thread' | 'outside_rounds' | 'call' | 'call_unread' | 'listening_round' | 'circle_event' | 'breakout_room';

export interface ForwardThreadEntry {
  authorName: string;
  body: string | null;
  createdAt: string;
  /** P1592: copied from the source so a forwarded transcription keeps its label. */
  isTranscription?: boolean;
  systemKind?: ChatSystemKind | null;
}

export interface ForwardSnapshot {
  authorName: string;
  body: string | null;
  createdAt: string;
  conversationKind: ChatKind | null;
  /** Clarify only: the source chat as the clarifier saw it (dm: the other person; group: "<Org> · General"; event: its title). */
  conversationTitle: string | null;
  /** P1592: the source was a transcription line / a system post (title alone, never "Deleted user"). */
  isTranscription?: boolean;
  systemKind?: ChatSystemKind | null;
  /** Clarify on a whole chat: the copy shows the chat itself (no author, words or thread); `newPoint` is New point's copy. */
  scope?: 'chat' | 'recording';
  newPoint?: boolean;
  /** P1632: a file's thread (its name; gone at 30 days, then `fileExpired`), or a thread started from a story button. */
  fileName?: string | null;
  fileExpired?: boolean;
  startKind?: ClarifyStartKind | null;
  /** Clarify on a live recording (scope 'recording'): when the read stopped (ISO), the press time. */
  recordingUntil?: string | null;
  /** Clarify only: the replies of the thread the message sat in, oldest first. */
  thread: ForwardThreadEntry[];
}

function asString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

export function asSystemKind(v: unknown): ChatSystemKind | null {
  return v === 'round_thread' || v === 'outside_rounds' || v === 'call' || v === 'call_unread' || v === 'listening_round' || v === 'breakout_room' ? v : null;
}

function mapThread(raw: unknown): ForwardThreadEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => {
    const entry = (e ?? {}) as Record<string, unknown>;
    return {
      authorName: asString(entry.author_name) ?? DELETED_USER_NAME,
      body: displaySystemBody(asString(entry.body), asString(entry.system_kind), asString(entry.created_at)),
      createdAt: asString(entry.created_at) ?? '',
      isTranscription: entry.is_transcription === true,
      systemKind: asSystemKind(entry.system_kind),
    };
  });
}

const START_KINDS: ClarifyStartKind[] = ['story', 'for_point', 'for_story', 'for_doc'];
/** P1632: only what the row carries, so an ordinary New point copy is unchanged. */
function storyStart(raw: Record<string, unknown>): Pick<ForwardSnapshot, 'fileName' | 'fileExpired' | 'startKind'> {
  const startKind = START_KINDS.find((k) => k === raw.start_kind);
  const fileName = asString(raw.file_name);
  return { ...(startKind ? { startKind } : {}), ...(fileName ? { fileName } : {}), ...(raw.file_expired === true ? { fileExpired: true } : {}) };
}

export function mapForwardSnapshot(raw: Record<string, unknown> | null): ForwardSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const kind = asString(raw.conversation_kind);
  return {
    authorName: asString(raw.author_name) ?? DELETED_USER_NAME,
    body: displaySystemBody(asString(raw.body), asString(raw.system_kind), asString(raw.created_at)),
    createdAt: asString(raw.created_at) ?? '',
    conversationKind: kind === 'dm' || kind === 'group' || kind === 'event' || kind === 'mirror' || kind === 'circle' ? kind : null,
    conversationTitle: asString(raw.conversation_title),
    isTranscription: raw.is_transcription === true,
    systemKind: asSystemKind(raw.system_kind),
    thread: mapThread(raw.thread),
    ...(raw.scope === 'chat' ? { scope: 'chat' as const, newPoint: raw.new_point === true, ...storyStart(raw) } : {}),
    ...(raw.scope === 'recording' ? { scope: 'recording' as const, recordingUntil: asString(raw.recording_until) } : {}),
  };
}
