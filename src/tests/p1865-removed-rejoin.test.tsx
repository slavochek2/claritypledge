/**
 * P1865 §3 (review round 1): a member the host removed gets Rejoin, on the call screen and in the call bar's place, only
 * when the server confirmed the removal and the call is still running; the event page says who can let them back in.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CallContextValue } from '@/app/contexts/call-context';
import { RemovedRejoin } from '@/app/components/calls/AfterLeaveActions';
import { AFTER_LEAVE_COPY } from '@/app/components/calls/call-screen-model';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { meetingRefusalMessage } from '@/app/prototypes/events/components/meeting-room-model';

function ctxWith(over: Partial<CallContextValue> & { failure?: string | null; status?: string } = {}) {
  const { failure = 'removed', status = 'failed', ...rest } = over;
  return {
    call: { status, failure },
    held: false,
    removedByHost: true,
    lastConversationId: 'chat-1',
    running: new Map([['chat-1', { id: 'call-1' }]]),
    dismiss: vi.fn(),
    setScreenOpen: vi.fn(),
    start: vi.fn(async () => undefined),
    ...rest,
  } as unknown as CallContextValue;
}

describe('P1865: Rejoin after the host removed this person', () => {
  it('shows Rejoin and starts the same chat\'s call', () => {
    const ctx = ctxWith();
    render(<RemovedRejoin ctx={ctx} testId="t" />);
    const button = screen.getByTestId('t');
    expect(button.textContent).toBe(AFTER_LEAVE_COPY.rejoin);
    fireEvent.click(button);
    expect(ctx.start).toHaveBeenCalledWith('chat-1');
  });

  it('a host removal that P1892 reads as own_time_over still shows Rejoin; without the server\'s word it does not', () => {
    const { unmount } = render(<RemovedRejoin ctx={ctxWith({ failure: 'own_time_over' })} testId="t" />);
    expect(screen.getByTestId('t').textContent).toBe(AFTER_LEAVE_COPY.rejoin);
    unmount();
    render(<RemovedRejoin ctx={ctxWith({ failure: 'own_time_over', removedByHost: false })} testId="t" />);
    expect(screen.queryByTestId('t')).toBeNull();
  });

  it.each([
    ['the server did not confirm it was the host', { removedByHost: false }],
    ['a guest (out of the meeting, not this call)', { held: true }],
    ['the call is no longer running', { running: new Map() }],
    ['another end', { failure: 'connection_lost' }],
    ['still in the call', { status: 'in-call', failure: null }],
  ])('no Rejoin when %s', (_label, over) => {
    render(<RemovedRejoin ctx={ctxWith(over as Partial<CallContextValue>)} testId="t" />);
    expect(screen.queryByTestId('t')).toBeNull();
  });
});

describe('P1865: the event page says who can let them back in', () => {
  it('only when the server confirmed the host removed them', () => {
    expect(meetingRefusalMessage('removed', false, true)).toBe(ROOM_CALL_COPY.removedByHost);
    expect(meetingRefusalMessage('removed', false, false)).toBe('You were removed from the meeting.');
    expect(meetingRefusalMessage('removed')).toBe('You were removed from the meeting.');
    expect(meetingRefusalMessage('own_time_over', false, true)).toBe(ROOM_CALL_COPY.removedByHost);
  });
});
