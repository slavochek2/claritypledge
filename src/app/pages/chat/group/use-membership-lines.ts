/**
 * @file use-membership-lines.ts
 * @description P1952: when the open chat receives an "added", "left" or "removed" line, tell the readers of the
 * group's info to read it again, so the title's member count follows. No polling. A batch of lines is one read.
 * Lines already there when the chat loaded, and older ones paged in, change nothing.
 */
import { useEffect, useRef } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { meetingInfoChanged } from '../meeting/use-meeting-info';

export const MEMBERSHIP_SETTLE_MS = 300;

const MEMBERSHIP = new Set(['added', 'left', 'removed']);

function changesMembers(m: ChatMessage): boolean {
  if (m.systemKind !== 'circle_event' || !m.body) return false;
  try {
    return MEMBERSHIP.has((JSON.parse(m.body) as { e?: string }).e ?? '');
  } catch {
    return false;
  }
}

/** Watches a group chat's own page; the copy embedded in a call leaves it to the page behind it. */
export function useMembershipLines(chat: Pick<ChatSummary, 'conversationId' | 'kind'>, embedded: boolean, conv: { status: string; server: readonly ChatMessage[] }): void {
  const conversationId = chat.kind === 'circle' && !embedded ? chat.conversationId : null;
  const ready = conv.status === 'ready';
  const messages = conv.server;
  /** The lines seen so far and the oldest message time at load (older pages are older still); null until the chat has loaded. */
  const known = useRef<{ id: string; since: number; seen: Set<string> } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!conversationId || !ready) return;
    const lines = messages.filter(changesMembers);
    if (known.current?.id !== conversationId) {
      const oldest = Math.min(...messages.map((m) => Date.parse(m.createdAt)));
      const since = Number.isFinite(oldest) ? oldest : 0;
      known.current = { id: conversationId, since, seen: new Set(lines.map((m) => m.id)) };
      return;
    }
    const { since, seen } = known.current;
    const fresh = lines.filter((m) => !seen.has(m.id) && Date.parse(m.createdAt) >= since);
    lines.forEach((m) => seen.add(m.id));
    if (fresh.length === 0) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => meetingInfoChanged(conversationId), MEMBERSHIP_SETTLE_MS);
  }, [conversationId, ready, messages]);
}
