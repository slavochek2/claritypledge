/**
 * @file p1800-circle-event-live-preview.test.ts
 * @description P1800: a group's circle_event line has a JSON body; the live Inbox patch must never put it into the
 * row's last message. It asks for a refetch instead (get_my_chats returns the sentence).
 */
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { patchRow } from '@/app/pages/chat/chat-refetch';

const JSON_BODY = '{"e":"added","actor":"u1","target":"u2","title":null}';
const row = (): ChatSummary => ({
  conversationId: 'c', kind: 'circle', unreadCount: 0,
  lastMessage: { id: 'a', authorId: 'u2', authorName: 'Ada', body: 'hello', kind: 'message', isDeleted: false, createdAt: '2026-12-02T10:00:00.000Z', systemKind: null },
} as unknown as ChatSummary);
const line = (over: Record<string, unknown> = {}): ChatMessage => ({
  id: 'x', conversationId: 'c', authorId: 'u1', body: JSON_BODY, kind: 'message', systemKind: 'circle_event', isDeleted: false,
  createdAt: '2026-12-03T10:00:00.000Z', threadRootId: null, clientId: null, ...over,
} as unknown as ChatMessage);

describe('P1800 live Inbox preview of a group line', () => {
  it('an INSERT never puts the JSON body into the last message and leaves the sentence to the debounced refresh', () => {
    const before = [row()];
    const after = patchRow(before, { type: 'INSERT', message: line() }, 'me', null, 'Ana');
    expect(after.unknown).toBe(false);
    expect(JSON.stringify(after.chats)).not.toContain('"e":"added"');
    expect(after.chats[0]?.lastMessage?.body).toBe('hello');
  });

  it('an UPDATE of the line that is the last message never shows its JSON either', () => {
    const last = row();
    (last.lastMessage as { id: string }).id = 'x';
    const after = patchRow([last], { type: 'UPDATE', message: line() }, 'me', null, null);
    expect(after.unknown).toBe(false);
    expect(after.chats[0]?.lastMessage?.body).not.toBe(JSON_BODY);
  });

  it('a batch of 28 added lines never asks for an immediate list read (one debounced read instead)', () => {
    let chats = [row()];
    let immediate = 0;
    for (let i = 0; i < 28; i++) {
      const r = patchRow(chats, { type: 'INSERT', message: line({ id: `l${i}` }) }, 'me', null, 'Ana');
      if (r.unknown) immediate++;
      chats = r.chats;
    }
    expect(immediate).toBe(0);
    expect(JSON.stringify(chats)).not.toContain('"e":"added"');
  });

  it('a group not yet in the list (someone just added) gets no immediate read per line either', () => {
    let immediate = 0;
    for (let i = 0; i < 28; i++) if (patchRow([], { type: 'INSERT', message: line({ id: `n${i}` }) }, 'me', null, 'Ana').unknown) immediate++;
    expect(immediate).toBe(0);
  });

  it('CONTROL: an ordinary message is still patched in place', () => {
    const after = patchRow([row()], { type: 'INSERT', message: line({ systemKind: null, body: 'hi', id: 'y' }) }, 'me', null, 'Ana');
    expect(after.unknown).toBe(false);
    expect(after.chats[0]?.lastMessage?.body).toBe('hi');
  });
});
