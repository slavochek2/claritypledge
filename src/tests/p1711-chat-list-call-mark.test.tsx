/**
 * @file p1711-chat-list-call-mark.test.tsx
 * @description P1711 D25, review round 2 (Codex 10): the chat list's call mark. A direct call still ringing is not
 * marked, whichever map holds it: the running map is also fed by chat-open reads and chat events, which carry ringing
 * direct calls too. Controls: a group call and an answered direct call are marked; no call, no mark.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatCall } from '@/app/data/chat-calls';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));

import { ChatListCallMark } from '@/app/pages/chat/call/ChatListCallMark';
import { fakeCtx } from './helpers/p1711-call-fakes';

const call = (over: Partial<ChatCall> = {}): ChatCall => ({
  id: 'k1', conversationId: 'c1', startedAt: '2026-11-25T10:00:00Z', endsAt: '2026-11-25T11:00:00Z', endedAt: null,
  endReason: null, startedBy: 'u2', video: false, ringUntil: null, rangAt: null, answeredAt: null, people: null, ...over,
} as ChatCall);
const show = (running: ChatCall | null) => {
  h.ctx.value = fakeCtx({ running: running ? new Map([['c1', running]]) : new Map() });
  return render(<ChatListCallMark conversationId="c1" />);
};

beforeEach(() => {
  h.ctx.value = null;
});

describe('P1711 chat list call mark', () => {
  it('a direct call still ringing, held in the running map, is not marked', () => {
    show(call({ ringUntil: '2026-11-25T10:00:45Z' }));
    expect(screen.queryByTestId('chat-row-call')).toBeNull();
  });

  it('control: an answered direct call in the running map is marked', () => {
    show(call({ ringUntil: '2026-11-25T10:00:45Z', answeredAt: '2026-11-25T10:00:10Z' }));
    expect(screen.getByTestId('chat-row-call')).toBeTruthy();
  });

  it('control: a group call is marked', () => {
    show(call());
    expect(screen.getByTestId('chat-row-call')).toBeTruthy();
  });

  it('control: no call, no mark', () => {
    show(null);
    expect(screen.queryByTestId('chat-row-call')).toBeNull();
  });
});
