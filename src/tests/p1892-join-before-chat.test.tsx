/**
 * @file p1892-join-before-chat.test.tsx
 * @description P1892: Join pressed in an event's room before its chat is known. The press used to be dropped without a word;
 * now it waits and joins once, and a chat that cannot be found says so.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventWithHost } from '@/app/types';
import type { UseCall } from '@/lib/calls/use-call';

const mocks = vi.hoisted(() => ({ getMyChats: vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-1' }, session: { user: { id: 'user-1' }, access_token: 't' } }) }));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => null, callBusy: () => false }));
vi.mock('@/app/prototypes/events/components/EventRoomAccess', () => ({ useEventRoomSelf: () => ({ self: null }) }));
vi.mock('@/app/data/chat-calls', () => ({ getRunningCall: vi.fn().mockResolvedValue(null), onChatCall: vi.fn(() => () => {}) }));
vi.mock('@/app/data/chat-service', () => ({ getMyChats: mocks.getMyChats }));

import { EventMeetingRoom } from '@/app/prototypes/events/components/EventMeetingRoom';

const START = new Date('2026-12-01T18:00:00Z').getTime();
const event = {
  id: 'evt-1', slug: 'online', title: 'Online', description: '', datetime: new Date(START).toISOString(), durationMinutes: 60,
  location: '', hostId: 'host-1', status: 'upcoming', meetingMode: 'online_cp', host: { id: 'host-1', name: 'Host' },
} as unknown as EventWithHost;
const chat = { conversationId: 'conv-1', kind: 'event', event: { id: 'evt-1' } };

let join: ReturnType<typeof vi.fn>;
const open = () => render(
  <MemoryRouter>
    <EventMeetingRoom event={event} now={START} isIosOverride={false} callOverride={{ status: 'idle', failure: null, tiles: [], join, leave: vi.fn() } as unknown as UseCall} />
  </MemoryRouter>,
);
const button = () => screen.getByTestId('meeting-join');

beforeEach(() => {
  join = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('no', 'NotAllowedError')) } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('P1892: Join before the event chat is known', () => {
  it('keeps the press, shows that it is joining, and joins once when the chat is there', async () => {
    let arrive: (list: unknown[]) => void = () => {};
    mocks.getMyChats.mockReturnValue(new Promise((r) => { arrive = r; }));
    open();
    fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-busy', 'true');
    expect(join).not.toHaveBeenCalled();
    await act(async () => { arrive([chat]); });
    await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
    expect(join.mock.calls[0]![0]).toBe('conv-1');
    expect(button()).not.toHaveAttribute('aria-busy');
  });

  it('does not join by itself when nobody pressed', async () => {
    mocks.getMyChats.mockResolvedValue([chat]);
    open();
    await act(async () => {});
    expect(join).not.toHaveBeenCalled();
  });

  it.each([['the list fails', () => Promise.reject(new Error('offline'))], ['the event has no chat', () => Promise.resolve([])]])('%s: the press ends in words, not in waiting', async (_what, answer) => {
    mocks.getMyChats.mockImplementation(answer);
    open();
    fireEvent.click(button());
    expect(await screen.findByTestId('meeting-refusal')).toHaveTextContent('Could not load the meeting room. Please refresh and try again.');
    expect(button()).toBeEnabled();
    expect(join).not.toHaveBeenCalled();
  });
});
