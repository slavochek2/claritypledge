/**
 * P1927 acceptance "Second race": the waiting-list join says `not_full` (a place opened), the page registers instead, and
 * someone else took the place meanwhile, so the registration says `full`. The page must offer the list again with the same
 * answers and show no toast. Pinned on all three forms that join the list: the mastermind step, the hike step and the meeting
 * questions step.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  register: vi.fn(), join: vi.fn(), joinList: vi.fn(), onList: vi.fn(), hike: vi.fn(), meeting: vi.fn(),
  toastError: vi.fn(), toast: vi.fn(),
}));
vi.mock('@/app/data/event-registration', () => ({ registerForEvent: (...a: unknown[]) => h.register(...a) }));
vi.mock('@/app/data/hike-registration', () => ({ registerForHike: (...a: unknown[]) => h.hike(...a) }));
vi.mock('@/app/data/meeting-registration', () => ({
  registerWithMeetingAnswers: (...a: unknown[]) => h.meeting(...a),
  myProfileHasLinkedin: async () => true,
}));
vi.mock('@/app/data/event-waitlist', async (orig) => ({
  ...(await orig<typeof import('@/app/data/event-waitlist')>()),
  joinWaitlist: (...a: unknown[]) => h.join(...a),
  joinWaitingList: (...a: unknown[]) => h.joinList(...a),
  getMyWaitlistEntry: (...a: unknown[]) => h.onList(...a),
  leaveWaitlist: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: Object.assign((m: string) => h.toast(m), { error: (m: string) => h.toastError(m), success: (m: string) => h.toast(m) }) }));

import { useRegistrationStep } from '@/app/prototypes/events/components/use-registration-step';
import { useMeetingRegistration } from '@/app/prototypes/events/components/use-meeting-registration';
import type { RegistrationAnswers } from '@/app/data/registration-answer-model';
import type { HikeAnswers } from '@/app/data/hike-answer-model';
import type { MeetingAnswers } from '@/app/data/meeting-question-model';

const EVENT = { id: 'e1', slug: 'night' };
const MASTERMIND: RegistrationAnswers = { participation: 'observer', observerPrep: 'home', phone: 'other', hope: 'learn', recordingAccepted: true };
const HIKE = { when: 'event', transport: null, freeSeats: null, help: null, helpOther: null } as unknown as HikeAnswers;
const MEETING = { linkedin: 'https://www.linkedin.com/in/example', frequency: 'hs_weekly', kinds: ['kickoff'], ownMeetings: [] } as unknown as MeetingAnswers;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.onList.mockResolvedValue(null);
});

function step() {
  const cb = { onRegistered: vi.fn(), onRefused: vi.fn(), onSessionLost: vi.fn(), onHikeRegistered: vi.fn() };
  const hook = renderHook(() => useRegistrationStep({ event: EVENT, userId: 'u1', full: true, ...cb }));
  return { ...hook, cb };
}

describe('second race: join says not_full, the registration then says full', () => {
  it('mastermind: the filled line and the waiting list again, the same answers, no toast', async () => {
    h.join.mockResolvedValueOnce('not_full');
    h.register.mockResolvedValueOnce('full');
    const { result, cb } = step();
    act(() => result.current.ask());
    expect(result.current.asking).toBe(true);
    let sent = false;
    await act(async () => { sent = await result.current.submit(MASTERMIND, { prep: 'now' }); });
    expect(h.join).toHaveBeenCalledTimes(1);
    expect(h.register).toHaveBeenCalledTimes(1);
    expect(sent).toBe(true);
    expect(result.current.asking).toBe(false);
    expect(cb.onRefused).toHaveBeenCalledWith('full');
    expect(result.current.filled).toBe(true);
    expect(result.current.prefill).toEqual(MASTERMIND);
    expect(result.current.prefillPrep).toBe('now');
    expect(result.current.onWaitlist).toBe(false);
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('hike: the filled line and the waiting list again, the same answers, no toast', async () => {
    h.joinList.mockResolvedValueOnce('not_full');
    h.hike.mockResolvedValueOnce('full');
    const { result, cb } = step();
    act(() => result.current.askHike());
    expect(result.current.asking).toBe(true);
    let sent = false;
    await act(async () => { sent = await result.current.submitHike(HIKE); });
    expect(h.joinList).toHaveBeenCalledTimes(1);
    expect(h.hike).toHaveBeenCalledTimes(1);
    expect(sent).toBe(true);
    expect(result.current.asking).toBe(false);
    expect(result.current.onWaitlist).toBe(false);
    expect(cb.onRefused).toHaveBeenCalledWith('full');
    expect(result.current.filled).toBe(true);
    expect(result.current.hikePrefill).toEqual(HIKE);
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
  });

  it('meeting questions: refused as full to the page, the same answers kept, no toast', async () => {
    h.joinList.mockResolvedValueOnce('not_full');
    h.meeting.mockResolvedValueOnce('full');
    const cb = { onRegistered: vi.fn(), onRefused: vi.fn(), onClosed: vi.fn(), onSessionLost: vi.fn(), onSignIn: vi.fn(), onListed: vi.fn() };
    const { result } = renderHook(() => useMeetingRegistration({ event: EVENT, userId: 'u1', full: true, ...cb }));
    await act(async () => { await result.current.ask(); });
    expect(result.current.asking).toBe(true);
    let sent = false;
    await act(async () => { sent = await result.current.submit(MEETING); });
    expect(h.joinList).toHaveBeenCalledTimes(1);
    expect(h.meeting).toHaveBeenCalledTimes(1);
    expect(sent).toBe(true);
    expect(result.current.asking).toBe(false);
    expect(cb.onRefused).toHaveBeenCalledWith('full');
    expect(cb.onListed).not.toHaveBeenCalled();
    expect(result.current.prefill).toEqual(MEETING);
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.toastError).not.toHaveBeenCalled();
  });
});
