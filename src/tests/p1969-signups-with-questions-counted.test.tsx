// @vitest-environment jsdom
/**
 * P1969: an event that asks questions before the place records `event_rsvp_completed` for a new place, like the direct
 * path does (P1640), and for nothing else. The hooks and the analytics helper are the real ones; only the server calls
 * and Mixpanel are stood in for.
 */
import { readFileSync } from 'node:fs';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ track: vi.fn(), hike: vi.fn(), event: vi.fn(), meeting: vi.fn(), joinHike: vi.fn(), join: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: h.track } }));
vi.mock('@/app/data/hike-registration', () => ({ registerForHike: h.hike }));
vi.mock('@/app/data/event-registration', () => ({ registerForEvent: h.event }));
vi.mock('@/app/data/meeting-registration', () => ({ registerWithMeetingAnswers: h.meeting, myProfileHasLinkedin: vi.fn().mockResolvedValue(true) }));
vi.mock('@/app/data/event-waitlist', () => ({
  joinWaitlist: h.join, joinWaitingList: h.joinHike, hikeWaitAnswers: (a: unknown) => a, meetingWaitAnswers: (a: unknown) => a,
  getMyWaitlistEntry: vi.fn().mockResolvedValue(null), leaveWaitlist: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { toast } from 'sonner';
import { useRegistrationStep } from '@/app/prototypes/events/components/use-registration-step';
import { useMeetingRegistration } from '@/app/prototypes/events/components/use-meeting-registration';

const EVENT = { id: 'e1', slug: 'walk', seriesSlug: 'social-hike' };
const onRegistered = vi.fn();
const pageCallbacks = () => ({ onRegistered, onHikeRegistered: onRegistered, onRefused: vi.fn(), onSessionLost: vi.fn(), onClosed: vi.fn(), onSignIn: vi.fn() });

type Answer = string;
interface Path { name: string; server: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn>; send: (full?: boolean, userId?: string) => Promise<void> }

const paths: Path[] = [
  {
    name: 'hike', server: h.hike, list: h.joinHike,
    send: async (full = false, userId = 'u1') => {
      const { result } = renderHook(() => useRegistrationStep({ event: EVENT, userId: userId || undefined, full, ...pageCallbacks() }));
      await act(async () => { await result.current.submitHike({ when: 'later', transport: 'car', freeSeats: 2, help: 'sweep', helpOther: null }); });
    },
  },
  {
    name: 'sales mastermind', server: h.event, list: h.join,
    send: async (full = false, userId = 'u1') => {
      const { result } = renderHook(() => useRegistrationStep({ event: EVENT, userId: userId || undefined, full, ...pageCallbacks() }));
      await act(async () => { await result.current.submit({} as Parameters<typeof result.current.submit>[0]); });
    },
  },
  {
    name: 'meeting questions', server: h.meeting, list: h.joinHike,
    send: async (full = false, userId = 'u1') => {
      const { result } = renderHook(() => useMeetingRegistration({ event: EVENT, userId: userId || undefined, full, ...pageCallbacks() }));
      await act(async () => { await result.current.submit({} as Parameters<typeof result.current.submit>[0]); });
    },
  },
];

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); });

describe.each(paths)('P1969: $name sign-up', ({ server, list, send }) => {
  it('a new place is counted once, with the event type', async () => {
    server.mockResolvedValue('ok');
    await send();
    expect(h.track.mock.calls).toEqual([['event_rsvp_completed', { event_id: 'e1', event_type: 'social-hike', path: 'signed_in' }]]);
  });

  it('a count that fails does not turn the new place into an error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.track.mockImplementationOnce(() => { throw new Error('analytics is down'); });
    server.mockResolvedValue('ok');
    await send();
    expect(onRegistered).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each<Answer>(['already', 'full', 'cancelled', 'closed', 'failed'])('%s is not counted', async (answer) => {
    server.mockResolvedValue(answer);
    await send();
    expect(server).toHaveBeenCalledTimes(1);
    expect(h.track).not.toHaveBeenCalled();
  });

  it('a call that throws is not counted', async () => {
    server.mockRejectedValue(new Error('network'));
    await send();
    expect(h.track).not.toHaveBeenCalled();
  });

  it('joining the waiting list is not counted; a place free after all is', async () => {
    list.mockResolvedValue('ok');
    await send(true);
    expect(server).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
    list.mockResolvedValue('not_full');
    server.mockResolvedValue('ok');
    await send(true);
    expect(h.track).toHaveBeenCalledTimes(1);
  });

  it('signed out nothing is sent or counted', async () => {
    await send(false, '');
    expect(server).not.toHaveBeenCalled();
    expect(h.track).not.toHaveBeenCalled();
  });
});

it('the event page hands both steps the series, so the type is not recorded as standalone', () => {
  const page = readFileSync('src/app/prototypes/events/components/EventDetail.tsx', 'utf8');
  expect(page.match(/event: event \? \{ id: event\.id, slug: event\.slug, seriesSlug: event\.seriesSlug \} : null,/g)?.length).toBe(2);
});
