/**
 * @file session-thread-title.ts
 * @description P1604 rule 6: a transcription session's thread is titled by its start, in the READER's time zone.
 * The server cannot know a reader's zone, so it stores the thread root's body as `session|<start ISO UTC>|<part_no>`
 * (system_kind 'outside_rounds') and the client turns that into a title when it maps a message.
 */

import { t } from '@lingui/core/macro';
import { INCOMPLETE_TITLE_SUFFIX } from '@/app/components/session/capture-notice-copy';
import { storedTitle } from './stored-words';
import { viewerShortDate, viewerTime } from '@/lib/viewer-time';

export interface SessionRoot {
  /** P1908: a breakout room's thread carries the room's name; a transcript's has none. */
  room?: string;
  startIso: string;
  partNo: number;
  /** Decision 4: someone's audio did not all arrive; the body ends in `|i`. */
  incomplete: boolean;
}

export function parseSessionRoot(body: string | null | undefined): SessionRoot | null {
  if (!body) return null;
  const m = /^session\|([^|]+)\|(\d+)(\|i)?$/.exec(body);
  if (!m) return null;
  const partNo = Number(m[2]);
  return Number.isNaN(Date.parse(m[1])) || partNo < 1 ? null : { startIso: m[1], partNo, incomplete: m[3] === '|i' };
}

/** P1908: the first message of a breakout room's thread. Stored as `'<room>' · breakout room`, which an older client shows as it
 *  is; its own time is when the room opened. */
export function parseRoomRoot(body: string | null | undefined, createdAt: string | null | undefined): SessionRoot | null {
  if (!body || !createdAt || Number.isNaN(Date.parse(createdAt))) return null;
  return { room: /^'(.+)' · breakout room$/s.exec(body)?.[1] ?? body, startIso: createdAt, partNo: 1, incomplete: false };
}

/** The transcript or the breakout room a message's thread stands for, if any. */
export function sessionRootOf(body: string | null, systemKind: string | null | undefined, createdAt: string): SessionRoot | null {
  if (systemKind === 'breakout_room') return parseRoomRoot(body, createdAt);
  return systemKind === 'outside_rounds' ? parseSessionRoot(body) : null;
}

export interface TitleOptions {
  locale?: string;
  /** Defaults to the reader's own zone. */
  timeZone?: string;
}

/** P1624: what follows the word in the title: the start, then the part and the incomplete mark when they apply. */
export function sessionRootMeta(root: SessionRoot, opts: TitleOptions = {}): string {
  if (root.room) {
    const openedAt = viewerTime(root.startIso, opts);
    return t`opened ${openedAt}`;
  }
  // the viewer's own locale and zone, the same formatter as the chat header's event time
  const date = viewerShortDate(root.startIso, opts);
  const time = viewerTime(root.startIso, opts);
  const partNo = root.partNo;
  const start = partNo > 1 ? t`${date}, ${time}, Part ${partNo}` : `${date}, ${time}`;
  return root.incomplete ? `${start} (${INCOMPLETE_TITLE_SUFFIX})` : start;
}

/** [FOUNDER DECISION: copy, proposed] "Transcript 3 Nov, 14:05", and ", Part 2" when the session rolled. */
export function sessionThreadTitle(body: string | null | undefined, opts: TitleOptions = {}): string | null {
  const root = parseSessionRoot(body);
  if (!root) return null;
  const start = sessionRootMeta(root, opts);
  return t`Transcript ${start}`;
}

/** The body to SHOW: the title for a session root, a breakout room's name with the time its thread began (P1908), every
 *  other body unchanged. */
export function displaySystemBody(body: string | null, systemKind: string | null | undefined, createdAt?: string | null): string | null {
  const room = systemKind === 'breakout_room' ? parseRoomRoot(body, createdAt) : null;
  if (room) return `${room.room} · ${sessionRootMeta(room)}`;
  if (body === null || (systemKind !== 'outside_rounds' && systemKind !== 'round_thread')) return body;
  return sessionThreadTitle(body) ?? storedTitle(body);
}
