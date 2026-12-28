/**
 * @file call-notices.ts
 * @description P1857 round 9, D113: what someone else did during a call, said for a few seconds in the one place at the top
 * (RoomNotices.tsx): a role reminder, Not now to your request, your round ended or a request withdrawn, someone joined or
 * left, someone started AI transcription (round 12, D128), a message, the host's own hours left (P1892), a message in a
 * breakout room and that the rooms are about to close (P1908). All show for the same time, longer when there is more to read. The list is kept outside the screen: a
 * minimised call takes its screen away, and what was not read yet is said when the call is back.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';

export type CallNoticeKind = 'reminder' | 'not-now' | 'round-over' | 'people' | 'transcription' | 'message' | 'hours' | 'room-message' | 'rooms-ending';

export interface CallNotice {
  /** The event it tells of: saying it again changes its words and not its time. */
  id: string;
  kind: CallNoticeKind;
  text: string;
  /** P1892: a page to read more on; following it closes the notice and minimises the call. */
  link?: { to: string; label: string };
  /** P1908: the breakout room's thread this message is in. */
  thread?: string;
  /** It was read to the end, closed, or pushed out by newer ones. */
  onGone?: () => void;
}

/** [FOUNDER DECISION: 8 seconds is a draft number, D113] Then 1 second for every 15 characters over 60. */
export const NOTICE_MS = 8000;
const SHORT = 60;
export const noticeMs = (text: string) => NOTICE_MS + Math.ceil(Math.max(0, text.length - SHORT) / 15) * 1000;
/** Once the pointer leaves, it does not vanish at that moment. */
export const AFTER_REST_MS = 2000;
export const MAX_NOTICES = 3;

let notices: readonly CallNotice[] = [];
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = () => notices;

function keep(next: readonly CallNotice[]) {
  const gone = notices.filter((n) => !next.some((k) => k.id === n.id));
  notices = next;
  for (const l of listeners) l();
  for (const n of gone) n.onGone?.();
}

/** One reminder, one message and one hours notice at a time: a newer one takes its place. */
const ONE_OF_A_KIND: ReadonlySet<CallNoticeKind> = new Set(['reminder', 'message', 'hours', 'rooms-ending']);
/** A breakout room's messages: one notice for each room (P1908). */
const replaces = (next: CallNotice, n: CallNotice) => n.kind === next.kind && (ONE_OF_A_KIND.has(next.kind) || (next.thread !== undefined && n.thread === next.thread));

/**
 * Which one goes when there are too many: the oldest, but never the hours (P1892): they are said once per join, and in a busy
 * call people join by the second. P1908: while a breakout room's message stands there, who joined or left goes before it.
 */
export function firstToGo(list: readonly CallNotice[]): CallNotice | undefined {
  const people = list.some((n) => n.kind === 'room-message') ? list.find((n) => n.kind === 'people') : undefined;
  return people ?? list.find((n) => n.kind !== 'hours');
}

export function sayInCall(notice: CallNotice): void {
  if (rewordNotice(notice.id, notice.text)) return;
  const all = [...notices.filter((n) => !replaces(notice, n)), notice];
  const out = all.length > MAX_NOTICES ? firstToGo(all) : undefined;
  keep(all.filter((n) => n !== out));
}

/** New words for one that is still shown (a name that loaded later). False when it is not. */
export function rewordNotice(id: string, text: string): boolean {
  const at = notices.find((n) => n.id === id);
  if (at && at.text !== text) keep(notices.map((n) => (n === at ? { ...n, text } : n)));
  return at !== undefined;
}

export function closeNotice(id: string): void {
  if (notices.some((n) => n.id === id)) keep(notices.filter((n) => n.id !== id));
}

export function closeNoticesOf(kind: CallNoticeKind): void {
  if (notices.some((n) => n.kind === kind)) keep(notices.filter((n) => n.kind !== kind));
}

/** That thread came on screen: what is said of it can be read there. */
export function closeNoticesOfThread(rootId: string): void {
  if (notices.some((n) => n.thread === rootId)) keep(notices.filter((n) => n.thread !== rootId));
}

/** Another call began: what the one before had to say is not said in this one. */
export function clearCallNotices(): void {
  if (notices.length) keep([]);
}

export const useCallNotices = () => useSyncExternalStore(subscribe, read, read);

/** Runs out only while `running`: the page is shown and nothing rests on the notice. */
export function useNoticeTime(text: string, running: boolean, onDone: () => void): void {
  const left = useRef(noticeMs(text));
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!running) return;
    const from = Date.now();
    const timer = setTimeout(() => done.current(), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(AFTER_REST_MS, left.current - (Date.now() - from));
    };
  }, [running]);
}
