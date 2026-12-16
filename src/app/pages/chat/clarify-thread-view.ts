/**
 * @file clarify-thread-view.ts
 * @description P1632: what a Clarify thread shows from how it was started: its opening question, the owner's existing story, and "Write it myself". Pure.
 */
import type { ChatMessage } from '@/app/data/chat-service';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyThreadMode, ClarifyThreadStart } from '@/app/data/clarify-story-types';
import { openingQuestion, type ThreadStart } from './clarify-story-lines';
import { writeMyselfHref } from './clarify-story-start';

export interface StoryThreadView {
  start: ThreadStart;
  /** The owner's own story on the point, shown in place of the question; null when there is none to show. */
  existing: string | null;
  question: string | null;
  /** The owner has written in this thread. */
  spoken: boolean;
  /** Where "Write it myself" goes, or null when it is not shown. */
  self: string | null;
  /** No "Another point" yet: a New point thread the owner has not replied in, or a thread showing the existing story. */
  awaitingFirstReply: boolean;
}

/** The latest card hit the daily limit or failed (a guess run counts too): the Mirror cannot help, so "Write it myself" shows. */
function mirrorStuck(last: ClarifyDraft | undefined): boolean {
  if (!last) return false;
  return last.state === 'capped' || last.state === 'failed' || last.guessStopped === true;
}

/** The latest card failed or hit the daily limit: its failure line carries "Write it myself" (founder, 2026-12-08), so the box below does not repeat it. */
export function footerSelf(drafts: ClarifyDraft[], self: string | null): string | null {
  const last = drafts[drafts.length - 1];
  return last?.state === 'failed' || last?.state === 'capped' ? null : self;
}

/**
 * `thread`: the server's answer for this thread. `messages`: the chat's messages, the thread's own among them. `choosing`: the topic choices are open
 * (decision 34): the Mirror is offering what to draft, so it is not stuck, even when an earlier draft on screen failed (round 46 review).
 */
export function storyThreadView(
  root: ChatMessage,
  thread: { mode: ClarifyThreadMode | null; start: ClarifyThreadStart | null },
  drafts: ClarifyDraft[],
  messages: ChatMessage[],
  userId: string,
  choosing = false,
): StoryThreadView {
  const snap = root.forwardSnapshot;
  const start: ThreadStart = { startKind: thread.start?.kind ?? snap?.startKind, newPoint: snap?.newPoint === true && !snap.fileName && !snap.fileExpired };
  const existing = thread.mode === 'existing_story' ? thread.start?.existingStoryId ?? null : null;
  const question = existing ? null : openingQuestion(start);
  const spoken = messages.some((m) => m.threadRootId === root.id && m.authorId === userId && !m.isDeleted);
  // decision 27: typing in the Mirror is writing it yourself, so the link shows only where the Mirror cannot help: the daily limit, or a failed draft
  const stuck = !choosing && mirrorStuck(drafts[drafts.length - 1]);
  const self = start.startKind && stuck ? writeMyselfHref(start.startKind, thread.start) : null;
  // P1722: a New point thread offers "Another point" only after the owner replied in it (a reply stays after its drafts are deleted)
  const awaitingFirstReply = !!existing || (snap?.newPoint === true && drafts.length === 0 && !spoken);
  return { start, existing, question, spoken, self, awaitingFirstReply };
}
