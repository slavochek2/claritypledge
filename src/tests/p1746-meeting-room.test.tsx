/**
 * @file p1746-meeting-room.test.tsx
 * @description P1746 — Unit tests for EventMeetingRoom and online event routing in
 * EventRoomGate, EventRoomReady, and EventRoomMeet.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventWithHost } from '@/app/types';
import type { ChatCall } from '@/app/data/chat-calls';
import { onChatCall } from '@/app/data/chat-calls';
import { PASS_REFUSALS, refusalOf } from '@/lib/calls/call-pass';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';

const mocks = vi.hoisted(() => ({
  roomCall: null as unknown,
  selfCalls: [] as Array<{ eventId: string | undefined; granted: boolean }>,
  accessState: {
    slug: 'online-fishbowl',
    event: null as EventWithHost | null,
    loading: false,
    isLoggedIn: true,
    granted: true,
    offline: false,
  },
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', name: 'Alex', email: 'alex@example.com' },
    session: { user: { id: 'user-1' }, access_token: 'tok-1' },
    isLoading: false,
    sessionChecked: true,
  }),
}));

vi.mock('@/app/contexts/offline-status-context', () => ({
  useConnectivity: () => ({ offline: false, reconnectTick: 0 }),
  useOfflinePageReport: () => {},
}));

vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ isCapturingForEvent: () => false }),
}));

vi.mock('@/app/contexts/call-context', () => ({
  useRoomCall: () => mocks.roomCall,
  callBusy: (s: string) => s === 'joining' || s === 'in-call' || s === 'reconnecting' || s === 'leaving',
}));

vi.mock('@/app/prototypes/events/components/EventRoomAccess', () => ({
  useEventRoomAccess: () => mocks.accessState,
  useEventRoomSelf: (event: EventWithHost | null, granted: boolean) => {
    mocks.selfCalls.push({ eventId: event?.id, granted });
    return {
      self: null,
      loading: false,
      refresh: vi.fn().mockResolvedValue(true),
      runSelfWrite: vi.fn().mockResolvedValue(undefined),
    };
  },
}));

vi.mock('@/app/prototypes/events/prep/PrepRoom', () => ({
  useRoomPrepGate: () => ({ gate: false }),
  PrepRoomGate: () => <div data-testid="prep-room-gate" />,
  PrepRoomBanner: () => null,
}));

vi.mock('@/app/prototypes/events/arrival/ArrivalGate', () => ({
  useArrivalGate: () => ({ gate: true, answered: vi.fn() }),
  ArrivalQuestion: () => <div data-testid="arrival-question" />,
}));

vi.mock('@/app/data/chat-calls', () => ({
  getRunningCall: vi.fn().mockResolvedValue(null),
  onChatCall: vi.fn(() => () => {}),
}));

vi.mock('@/app/data/chat-service', () => ({
  getMyChats: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/app/pages/chat/ConversationPane', () => ({
  ConversationPane: ({ conversationId }: { conversationId: string }) => (
    <div data-testid="embedded-chat" data-conversation={conversationId} />
  ),
}));

vi.mock('@/app/prototypes/events/prep/EventPrepPage', () => ({
  PrepFlow: ({ room }: { room?: { onStep: (step: string) => void } }) => (
    <div data-testid="inline-prep-flow">
      <button type="button" onClick={() => room?.onStep('principle')}>Done prep</button>
    </div>
  ),
}));

import {
  DESKTOP_PAGE_SIZE,
  EventMeetingRoom,
  MOBILE_PAGE_SIZE,
  computeMeetingWindow,
  meetingRefusalMessage,
} from '@/app/prototypes/events/components/EventMeetingRoom';
import { meetingGridRows } from '@/app/prototypes/events/components/meeting-room-model';
import { EventRoomGate, EventRoomGateScreen } from '@/app/prototypes/events/components/EventRoomGate';
import { EventRoomReady } from '@/app/prototypes/events/components/EventRoomReady';
import { EventRoomMeet } from '@/app/prototypes/events/components/EventRoomMeet';

const BASE_START = new Date('2026-12-01T18:00:00Z').getTime();

function makeEvent(overrides: Partial<EventWithHost> = {}): EventWithHost {
  return {
    id: 'evt-1',
    slug: 'online-fishbowl',
    title: 'Weekly Online Fishbowl',
    description: 'An online discussion',
    datetime: new Date(BASE_START).toISOString(),
    durationMinutes: 60,
    timezone: 'UTC',
    location: '',
    hostId: 'host-1',
    createdAt: '2026-11-01T00:00:00Z',
    status: 'upcoming',
    meetingMode: 'online_cp',
    host: { id: 'host-1', name: 'Host', email: 'host@example.com' } as EventWithHost['host'],
    rsvpCount: 5,
    ...overrides,
  } as EventWithHost;
}

function makeFakeCall(overrides: Partial<UseCall> = {}): UseCall {
  return {
    status: 'idle',
    failure: null,
    muted: false,
    cameraOn: false,
    cameraPending: false,
    cameraError: false,
    cameraSendFailed: false,
    micLost: false,
    audioBlocked: false,
    tiles: [],
    join: vi.fn().mockResolvedValue(undefined),
    leave: vi.fn().mockResolvedValue(undefined),
    endedByServer: vi.fn().mockResolvedValue(undefined),
    toggleMute: vi.fn().mockResolvedValue(undefined),
    toggleCamera: vi.fn().mockResolvedValue(undefined),
    reacquireMic: vi.fn().mockResolvedValue(undefined),
    startAudio: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function makeTiles(count: number): CallTile[] {
  return Array.from({ length: count }, (_, i) => ({
    identity: `p-${i + 1}`,
    name: `Participant ${i + 1}`,
    isLocal: i === 0,
    isSpeaking: false,
    micMuted: false,
    video: null,
  }));
}

function makeRunningCall(people: number): ChatCall {
  return {
    id: 'call-1',
    conversationId: 'conv-1',
    startedAt: new Date(BASE_START).toISOString(),
    endsAt: new Date(BASE_START + 75 * 60_000).toISOString(),
    endedAt: null,
    endReason: null,
    startedBy: 'host-1',
    video: false,
    ringUntil: null,
    rangAt: null,
    answeredAt: null,
    people,
  };
}

function renderWithRouter(ui: React.ReactElement, initialEntries: string[] = ['/events/online-fishbowl/room']) {
  return render(<MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>);
}

beforeEach(() => {
  mocks.selfCalls = [];
  mocks.accessState = {
    slug: 'online-fishbowl',
    event: makeEvent(),
    loading: false,
    isLoggedIn: true,
    granted: true,
    offline: false,
  };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn().mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError')),
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('P1746: schedule window and refusal copy helpers', () => {
  it('P1787: computes open at start - 45m and close at min(end + 15m, start + 180m)', () => {
    const shortEvt = makeEvent({ durationMinutes: 60 });
    expect(computeMeetingWindow(shortEvt, BASE_START - 46 * 60_000).state).toBe('too_early');
    expect(computeMeetingWindow(shortEvt, BASE_START - 45 * 60_000).state).toBe('open');
    expect(computeMeetingWindow(shortEvt, BASE_START + 74 * 60_000).state).toBe('open');
    expect(computeMeetingWindow(shortEvt, BASE_START + 75 * 60_000).state).toBe('ended');

    const longEvt = makeEvent({ durationMinutes: 180 });
    expect(computeMeetingWindow(longEvt, BASE_START + 179 * 60_000).state).toBe('open');
    expect(computeMeetingWindow(longEvt, BASE_START + 180 * 60_000).state).toBe('ended');

    const noDurationEvt = makeEvent({ durationMinutes: 0 });
    expect(computeMeetingWindow(noDurationEvt, BASE_START + 179 * 60_000).state).toBe('open');
    expect(computeMeetingWindow(noDurationEvt, BASE_START + 180 * 60_000).state).toBe('ended');
  });

  it('formats full and capacity refusal messages', () => {
    // P1892: a full call says so without a head count; the chat is named only to someone who can write there.
    expect(meetingRefusalMessage('call_full')).toBe('This call is full.');
    expect(meetingRefusalMessage('call_full', false)).toBe('This call is full.');
    expect(meetingRefusalMessage('call_full', true)).toBe('This call is full. You can still write in the chat.');
    expect(meetingRefusalMessage('month_used')).toBe('The call service is at capacity');
    expect(meetingRefusalMessage('busy')).toBe('The call service is at capacity');
    expect(meetingRefusalMessage('sweep_down')).toBe('The call service is at capacity');
    expect(meetingRefusalMessage('host_hours_used')).toBe("The host has used this month's meeting hours.");
  });

  it('recognizes meeting_cancelled and meeting_not_open as known pass refusals', async () => {
    expect(PASS_REFUSALS).toContain('meeting_cancelled');
    expect(PASS_REFUSALS).toContain('meeting_not_open');
    const make403 = (reason: string) => ({
      context: new Response(JSON.stringify({ reason }), { status: 403, headers: { 'Content-Type': 'application/json' } }),
    });
    expect(await refusalOf(make403('meeting_cancelled'))).toBe('meeting_cancelled');
    expect(await refusalOf(make403('meeting_not_open'))).toBe('meeting_not_open');
  });
});

describe('P1746: EventMeetingRoom UX states (no decorative disabled Join button)', () => {
  it('renders cancelled state with no Join button', () => {
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent({ status: 'cancelled' })}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
      />,
    );
    expect(screen.getByTestId('meeting-cancelled')).toBeTruthy();
    expect(screen.getByText('This event was cancelled.')).toBeTruthy();
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });

  it('renders after-event ended state with link to event chat and no Join button', () => {
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent({ durationMinutes: 60 })}
        now={BASE_START + 75 * 60_000}
        conversationIdOverride="conv-1"
        isIosOverride={false}
      />,
    );
    expect(screen.getByTestId('meeting-ended')).toBeTruthy();
    expect(screen.getByText('This meeting has ended.')).toBeTruthy();
    const chatLink = screen.getByTestId('meeting-chat-link');
    expect(chatLink.getAttribute('href')).toBe('/chats/c/conv-1');
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });

  it('renders too-early state (>45m before start) with start info and no Join button', () => {
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START - 50 * 60_000}
        conversationIdOverride="conv-1"
        isIosOverride={false}
      />,
    );
    expect(screen.getByTestId('meeting-too-early')).toBeTruthy();
    expect(screen.getByText('Opens 45 minutes before start')).toBeTruthy();
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });

  it('renders iPhone/iPad state mentioning computer or Android, links event chat, and renders NO Join button', () => {
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={true}
      />,
    );
    expect(screen.getByTestId('meeting-ios-unsupported')).toBeTruthy();
    expect(screen.getByText(/computer or an Android phone/i)).toBeTruthy();
    expect(screen.getByTestId('meeting-chat-link').getAttribute('href')).toBe('/chats/c/conv-1');
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });

  it('shows ended state when meeting closes under someone (call_over / server disconnect)', () => {
    const endedCall = makeFakeCall({ status: 'failed', failure: 'call_over' });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START + 10 * 60_000}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        callOverride={endedCall}
      />,
    );
    expect(screen.getByTestId('meeting-ended')).toBeTruthy();
    expect(screen.getByText('This meeting has ended.')).toBeTruthy();
    expect(screen.getByTestId('meeting-chat-link').getAttribute('href')).toBe('/chats/c/conv-1');
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });
});

describe('P1746: Pre-join lobby, denied mic, refusal messages, and roster-write timing', () => {
  it('allows joining muted when microphone is denied and shows instructions on how to turn mic on', async () => {
    const fakeCall = makeFakeCall({ status: 'idle' });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        initialCallState={makeRunningCall(4)}
        callOverride={fakeCall}
      />,
    );

    expect(screen.getByTestId('meeting-who-is-in').textContent).toContain('4 people in the meeting');

    await waitFor(() => {
      expect(screen.getByTestId('meeting-mic-instructions')).toBeTruthy();
    });
    expect(screen.getByTestId('meeting-mic-instructions').textContent).toMatch(/site settings|Microphone/i);

    const joinBtn = screen.getByTestId('meeting-join');
    expect((joinBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(joinBtn);

    await waitFor(() => {
      expect(fakeCall.join).toHaveBeenCalledWith('conv-1', { muted: true });
    });

    // Roster row must NOT be written before Join succeeds
    expect(mocks.selfCalls.every((c) => c.granted === false)).toBe(true);
  });

  it('shows full meeting message on call_full refusal', async () => {
    const fullCall = makeFakeCall({ status: 'failed', failure: 'call_full' });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        initialCallState={makeRunningCall(89)}
        callOverride={fullCall}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('meeting-refusal').textContent).toBe('This call is full.');
    });
    await act(async () => {});
  });

  it('P1892: tells someone who can write in the chat that they still can, on call_full refusal', async () => {
    const fullCall = makeFakeCall({ status: 'failed', failure: 'call_full' });
    renderWithRouter(
      <ChatContext.Provider value={{ chats: [{ conversationId: 'conv-1' }] } as unknown as ChatContextValue}>
        <EventMeetingRoom
          event={makeEvent()}
          now={BASE_START}
          conversationIdOverride="conv-1"
          isIosOverride={false}
          initialCallState={makeRunningCall(14)}
          callOverride={fullCall}
        />
      </ChatContext.Provider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('meeting-refusal').textContent).toBe('This call is full. You can still write in the chat.');
    });
    // Join stays usable, so the person can try again once someone leaves.
    expect((screen.getByTestId('meeting-join') as HTMLButtonElement).disabled).toBe(false);
    await act(async () => {});
  });

  it.each(['month_used', 'busy', 'sweep_down'] as const)(
    'shows capacity message on %s refusal',
    async (reason) => {
      const capCall = makeFakeCall({ status: 'failed', failure: reason });
      renderWithRouter(
        <EventMeetingRoom
          event={makeEvent()}
          now={BASE_START}
          conversationIdOverride="conv-1"
          isIosOverride={false}
          callOverride={capCall}
        />,
      );
      expect(screen.getByTestId('meeting-refusal').textContent).toBe('The call service is at capacity');
      await act(async () => {});
    },
  );

  it('shows "No one has joined yet" in the lobby without Prepare first or Open event chat buttons', async () => {
    const fakeCall = makeFakeCall({ status: 'idle' });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        callOverride={fakeCall}
      />,
    );
    await act(async () => {});
    expect(screen.getByTestId('meeting-who-is-in').textContent).toBe('No one has joined yet');
    expect(screen.queryByTestId('meeting-prepare-first')).toBeNull();
    expect(screen.queryByTestId('meeting-chat-link')).toBeNull();
    expect(mocks.selfCalls.every((c) => c.granted === false)).toBe(true);
  });

  it('opens Prepare first inline from too-early state and returns without writing useEventRoomSelf', async () => {
    const fakeCall = makeFakeCall({ status: 'idle' });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START - 50 * 60_000}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        callOverride={fakeCall}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByTestId('meeting-prepare-first'));
    expect(screen.getByTestId('meeting-inline-prep')).toBeTruthy();

    fireEvent.click(screen.getByTestId('meeting-prep-back'));
    expect(screen.getByTestId('meeting-too-early')).toBeTruthy();
    await act(async () => {});
    expect(mocks.selfCalls.every((c) => c.granted === false)).toBe(true);
  });
  it('writes useEventRoomSelf roster row once Join succeeds (in-call)', () => {
    const joinedCall = makeFakeCall({ status: 'in-call', tiles: makeTiles(2) });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        isDesktopOverride={true}
        callOverride={joinedCall}
      />,
    );
    expect(mocks.selfCalls.some((c) => c.granted === true)).toBe(true);
  });
});

describe('P1746: Inside meeting — unified CallStage paged tiles, Google Meet rows, and pinned-pair slot', () => {
  it('pages >4 participants on mobile with Next/Previous controls and swipe', () => {
    const tiles = makeTiles(6);
    const inCall = makeFakeCall({ status: 'in-call', tiles });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        isDesktopOverride={false}
        callOverride={inCall}
      />,
    );

    const grid = screen.getByTestId('call-group-grid');
    expect(within(grid).getAllByTestId('call-tile')).toHaveLength(MOBILE_PAGE_SIZE);
    expect(grid.getAttribute('data-cols')).toBe('2');
    expect(screen.getByTestId('meeting-page-indicator').textContent).toBe('Page 1 of 2');
    expect(within(grid).getByText('Participant 1')).toBeTruthy();
    expect(within(grid).queryByText('Participant 5')).toBeNull();

    // Next page
    fireEvent.click(screen.getByTestId('meeting-page-next'));
    expect(within(screen.getByTestId('call-group-grid')).getAllByTestId('call-tile')).toHaveLength(2);
    expect(screen.getByTestId('call-group-grid').getAttribute('data-cols')).toBe('2');
    expect(within(screen.getByTestId('call-group-grid')).getByText('Participant 5')).toBeTruthy();
    expect(screen.getByTestId('meeting-page-indicator').textContent).toBe('Page 2 of 2');

    // Previous page
    fireEvent.click(screen.getByTestId('meeting-page-prev'));
    expect(screen.getByTestId('meeting-page-indicator').textContent).toBe('Page 1 of 2');

    // Horizontal swipe left → page 2
    const stage = screen.getByTestId('call-group-grid').parentElement!;
    fireEvent.touchStart(stage, { touches: [{ clientX: 250 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 120 }] });
    expect(screen.getByTestId('meeting-page-indicator').textContent).toBe('Page 2 of 2');
  });

  it('pages >9 participants on desktop with Google Meet centered rows', () => {
    const tiles = makeTiles(11);
    const inCall = makeFakeCall({ status: 'in-call', tiles });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        isDesktopOverride={true}
        callOverride={inCall}
      />,
    );

    const grid = screen.getByTestId('call-group-grid');
    expect(within(grid).getAllByTestId('call-tile')).toHaveLength(DESKTOP_PAGE_SIZE);
    expect(grid.getAttribute('data-cols')).toBe('3');
    expect(screen.getByTestId('meeting-page-indicator').textContent).toBe('Page 1 of 2');
  });

  it('renders pinnedParticipantIds in the pinned-pair slot, everyone else in the strip under it', () => {
    const tiles = makeTiles(6);
    const inCall = makeFakeCall({ status: 'in-call', tiles });
    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
        isDesktopOverride={false}
        pinnedParticipantIds={['p-2', 'p-5']}
        callOverride={inCall}
      />,
    );

    const pinned = screen.getByTestId('meeting-pinned-pair');
    expect(within(pinned).getAllByTestId('meeting-pinned-tile')).toHaveLength(2);
    expect(within(pinned).getByText('Participant 2')).toBeTruthy();
    expect(within(pinned).getByText('Participant 5')).toBeTruthy();

    // P1857, D3: during a round everyone else stands in a strip, not on pages.
    const grid = screen.getByTestId('call-strip');
    expect(within(grid).getAllByTestId('call-tile')).toHaveLength(4);
    expect(within(grid).queryByText('Participant 2')).toBeNull();
    expect(within(grid).queryByText('Participant 5')).toBeNull();
  });
});

describe('P1746: EventRoomGate, EventRoomReady, and EventRoomMeet online routing', () => {
  it('EventRoomGateScreen appends returnTo only when provided', () => {
    const { rerender } = renderWithRouter(
      <EventRoomGateScreen slug="my-event" isLoggedIn={false} returnTo="/events/my-event/room" />,
    );
    expect(screen.getByTestId('room-gate-register').getAttribute('href')).toBe(
      '/events/my-event?returnTo=%2Fevents%2Fmy-event%2Froom',
    );

    rerender(
      <MemoryRouter>
        <EventRoomGateScreen slug="my-event" isLoggedIn={false} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('room-gate-register').getAttribute('href')).toBe('/events/my-event');
  });

  it('EventRoomGate renders clickable external link for online_external and skips ArrivalQuestion', () => {
    mocks.accessState.event = makeEvent({
      meetingMode: 'online_external',
      location: 'https://meet.google.com/abc-defg-hij',
    });
    renderWithRouter(<EventRoomGate />);
    expect(screen.getByTestId('external-meeting-card')).toBeTruthy();
    const link = screen.getByTestId('external-meeting-link');
    expect(link.getAttribute('href')).toBe('https://meet.google.com/abc-defg-hij');
    expect(screen.queryByTestId('arrival-question')).toBeNull();
    expect(screen.queryByTestId('meeting-lobby')).toBeNull();
  });

  it('EventRoomGate renders plain text for online_external when location is not an http/https URL', () => {
    mocks.accessState.event = makeEvent({
      meetingMode: 'online_external',
      location: 'Zoom link emailed 15 minutes before start',
    });
    renderWithRouter(<EventRoomGate />);
    expect(screen.getByTestId('external-meeting-text').textContent).toBe('Zoom link emailed 15 minutes before start');
    expect(screen.queryByTestId('external-meeting-link')).toBeNull();
  });

  it('EventRoomReady and EventRoomMeet redirect online events to /events/:slug/room', () => {
    mocks.accessState.event = makeEvent({ meetingMode: 'online_cp' });

    const r1 = render(
      <MemoryRouter initialEntries={['/events/online-fishbowl/ready']}>
        <Routes>
          <Route path="/events/:slug/ready" element={<EventRoomReady />} />
          <Route path="/events/:slug/room" element={<div data-testid="landed-on-room" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('landed-on-room')).toBeTruthy();
    r1.unmount();

    render(
      <MemoryRouter initialEntries={['/events/online-fishbowl/meet']}>
        <Routes>
          <Route path="/events/:slug/meet" element={<EventRoomMeet />} />
          <Route path="/events/:slug/room" element={<div data-testid="landed-on-room" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('landed-on-room')).toBeTruthy();
  });

  it('EventRoomGate skips ArrivalQuestion and renders EventMeetingRoom for online_cp without writing roster', async () => {
    mocks.accessState.event = makeEvent({
      meetingMode: 'online_cp',
      datetime: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    renderWithRouter(<EventRoomGate />);
    expect(screen.getByTestId('meeting-lobby')).toBeTruthy();
    expect(screen.queryByTestId('arrival-question')).toBeNull();
    await act(async () => {});
    expect(mocks.selfCalls.every((c) => c.granted === false)).toBe(true);
  });

  it('EventRoomGate passes returnTo to gate screen for ungranted online events and omits it for in_person', () => {
    mocks.accessState.granted = false;
    mocks.accessState.isLoggedIn = false;
    mocks.accessState.event = makeEvent({ meetingMode: 'online_cp' });
    const r1 = renderWithRouter(<EventRoomGate />);
    expect(screen.getByTestId('room-gate-register').getAttribute('href')).toBe(
      '/events/online-fishbowl?returnTo=%2Fevents%2Fonline-fishbowl%2Froom',
    );
    r1.unmount();

    mocks.accessState.event = makeEvent({ meetingMode: 'in_person' });
    renderWithRouter(<EventRoomGate />);
    expect(screen.getByTestId('room-gate-register').getAttribute('href')).toBe('/events/online-fishbowl');
  });

  it('keeps Join available after idle empty/alone call end inside the window, but hides Join on hour/cancelled', () => {
    let emitCall: ((c: ChatCall) => void) | null = null;
    vi.mocked(onChatCall).mockImplementation((cb) => {
      emitCall = cb;
      return () => { emitCall = null; };
    });

    const { unmount } = renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
      />,
    );
    expect(screen.getByTestId('meeting-join')).toBeTruthy();

    act(() => {
      emitCall?.({ ...makeRunningCall(0), endedAt: new Date(BASE_START + 5 * 60_000).toISOString(), endReason: 'empty' });
    });
    expect(screen.getByTestId('meeting-join')).toBeTruthy();
    expect(screen.queryByTestId('meeting-ended')).toBeNull();

    act(() => {
      emitCall?.({ ...makeRunningCall(0), endedAt: new Date(BASE_START + 10 * 60_000).toISOString(), endReason: 'alone' });
    });
    expect(screen.getByTestId('meeting-join')).toBeTruthy();
    expect(screen.queryByTestId('meeting-ended')).toBeNull();

    act(() => {
      emitCall?.({ ...makeRunningCall(0), endedAt: new Date(BASE_START + 15 * 60_000).toISOString(), endReason: 'cancelled' });
    });
    expect(screen.getByTestId('meeting-ended')).toBeTruthy();
    expect(screen.queryByTestId('meeting-join')).toBeNull();
    unmount();

    renderWithRouter(
      <EventMeetingRoom
        event={makeEvent()}
        now={BASE_START}
        conversationIdOverride="conv-1"
        isIosOverride={false}
      />,
    );
    expect(screen.getByTestId('meeting-join')).toBeTruthy();
    act(() => {
      emitCall?.({ ...makeRunningCall(0), endedAt: new Date(BASE_START + 60 * 60_000).toISOString(), endReason: 'hour' });
    });
    expect(screen.getByTestId('meeting-ended')).toBeTruthy();
    expect(screen.queryByTestId('meeting-join')).toBeNull();
  });

  it('arranges 1-9 desktop tiles and 1-4 mobile tiles in balanced Google Meet-style centered rows', () => {
    expect(meetingGridRows(1, true)).toEqual([1]);
    expect(meetingGridRows(2, true)).toEqual([2]);
    expect(meetingGridRows(3, true)).toEqual([2, 1]);
    expect(meetingGridRows(4, true)).toEqual([2, 2]);
    expect(meetingGridRows(5, true)).toEqual([3, 2]);
    expect(meetingGridRows(6, true)).toEqual([3, 3]);
    expect(meetingGridRows(7, true)).toEqual([3, 2, 2]);
    expect(meetingGridRows(8, true)).toEqual([3, 3, 2]);
    expect(meetingGridRows(9, true)).toEqual([3, 3, 3]);
    expect(meetingGridRows(1, false)).toEqual([1]);
    expect(meetingGridRows(2, false)).toEqual([1, 1]);
    expect(meetingGridRows(3, false)).toEqual([2, 1]);
    expect(meetingGridRows(4, false)).toEqual([2, 2]);
  });
});

describe('P1865: the event page after the host removed this person (provider-backed call)', () => {
  afterEach(() => { mocks.roomCall = null; });

  // The provider lets go of the call's chat once the call has ended: conversationId is null, lastConversationId remains.
  const ended = (failure: string, lastConversationId: string | null) => ({
    call: makeFakeCall({ status: 'failed', failure: failure as UseCall['failure'] }),
    conversationId: null,
    lastConversationId,
    removedByHost: true,
    held: false,
    start: vi.fn(),
    running: new Map([['conv-1', makeRunningCall(4)]]),
  });

  for (const failure of ['removed', 'own_time_over']) {
    it(`says the host removed them (${failure}) for this meeting's chat`, async () => {
      mocks.roomCall = ended(failure, 'conv-1');
      renderWithRouter(
        <EventMeetingRoom event={makeEvent()} now={BASE_START} conversationIdOverride="conv-1" isIosOverride={false} initialCallState={makeRunningCall(4)} />,
      );
      await waitFor(() => {
        expect(screen.getByTestId('meeting-refusal').textContent).toBe('You were removed from the call. Only the host can let you back in.');
      });
    });
  }

  it('says nothing for a removal from another chat, one the server did not confirm, or any other end', async () => {
    mocks.roomCall = ended('removed', 'conv-other');
    renderWithRouter(
      <EventMeetingRoom event={makeEvent()} now={BASE_START} conversationIdOverride="conv-1" isIosOverride={false} initialCallState={makeRunningCall(4)} />,
    );
    await act(async () => {});
    expect(screen.queryByTestId('meeting-refusal')).toBeNull();
    cleanup();
    for (const failure of ['removed', 'own_time_over']) {
      cleanup();
      mocks.roomCall = { ...ended(failure, 'conv-1'), removedByHost: false };
      renderWithRouter(
        <EventMeetingRoom event={makeEvent()} now={BASE_START} conversationIdOverride="conv-1" isIosOverride={false} initialCallState={makeRunningCall(4)} />,
      );
      await act(async () => {});
      expect(screen.queryByTestId('meeting-refusal'), `${failure} not confirmed as the host's`).toBeNull();
    }
    cleanup();
    mocks.roomCall = ended('connection_lost', 'conv-1');
    renderWithRouter(
      <EventMeetingRoom event={makeEvent()} now={BASE_START} conversationIdOverride="conv-1" isIosOverride={false} initialCallState={makeRunningCall(4)} />,
    );
    await act(async () => {});
    expect(screen.queryByTestId('meeting-refusal')).toBeNull();
  });

  it('shows no end while this page does not know its chat yet, whatever ended elsewhere (review round 10)', async () => {
    for (const lastConversationId of [null, 'conv-other']) {
      cleanup();
      mocks.roomCall = ended('removed', lastConversationId);
      renderWithRouter(<EventMeetingRoom event={makeEvent()} now={BASE_START} isIosOverride={false} initialCallState={makeRunningCall(4)} />);
      await act(async () => {});
      expect(screen.queryByTestId('meeting-refusal')?.textContent ?? '', `last chat ${lastConversationId}`).not.toMatch(/removed/i);
    }
  });
});
