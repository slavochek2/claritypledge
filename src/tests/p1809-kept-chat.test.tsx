/** P1809: the end screen of a guest's call keeps the meeting's name after the meeting has left their chat list. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const room = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => room.value }));

vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ open: vi.fn(), stopping: false, phase: 'idle', roomId: null, conversationId: null, eventId: null, barVisible: false, endMyCapture: vi.fn() }) }));

vi.mock('@/auth', async (orig) => ({ ...(await orig<object>()), useAuth: () => ({ user: { id: 'g1', name: 'Gina' }, session: { user: { id: 'g1', is_anonymous: true } } }) }));

import { ChatContext } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';
import { CallScreen } from '@/app/components/calls/CallScreen';

const meeting = (id: string, title: string) => ({ conversationId: id, kind: 'circle', title }) as unknown as ChatSummary;
const ended = (id: string) => fakeCtx({
  screenOpen: true, held: true, conversationId: null, lastConversationId: id, endReason: 'hour',
  call: fakeCall({ status: 'failed', failure: 'removed' }),
} as never);
const ui = (chats: ChatSummary[]) => (
  <MemoryRouter>
    <ChatContext.Provider value={{ chats, userId: 'g1', authors: new Map(), goToChat: vi.fn() } as never}><CallScreen /></ChatContext.Provider>
  </MemoryRouter>
);

describe('the end screen', () => {
  it('keeps the meeting name once the meeting has left the list', async () => {
    room.value = ended('c1');
    const { rerender } = render(ui([meeting('c1', 'Garden plans')]));
    expect(await screen.findByRole('heading', { name: 'Garden plans' })).toBeTruthy();
    rerender(ui([]));
    expect(screen.getByRole('heading', { name: 'Garden plans' })).toBeTruthy();
  });

  it('never shows that name on another call', async () => {
    room.value = ended('c1');
    const { rerender } = render(ui([meeting('c1', 'Garden plans')]));
    await screen.findByRole('heading', { name: 'Garden plans' });
    room.value = ended('c2');
    rerender(ui([]));
    expect(screen.queryByText('Garden plans')).toBeNull();
  });
});
