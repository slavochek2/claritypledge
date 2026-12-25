/**
 * P1927 /finish review round 1, the page side:
 * - a mastermind join keeps the answers just sent, so "Change my answers" opens with them in the same visit;
 * - on a hidden limited event, the sign-up return waits until the places are read, so it joins the list when full
 *   instead of trying to register first.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ register: vi.fn(), join: vi.fn(), onList: vi.fn(), leave: vi.fn() }));
vi.mock('@/app/data/event-registration', () => ({ registerForEvent: (...a: unknown[]) => h.register(...a) }));
vi.mock('@/app/data/event-waitlist', () => ({
  joinWaitlist: (...a: unknown[]) => h.join(...a),
  getMyWaitlistEntry: (...a: unknown[]) => h.onList(...a),
  leaveWaitlist: (...a: unknown[]) => h.leave(...a),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { useRegistrationStep } from '@/app/prototypes/events/components/use-registration-step';
import { useRegistrationReturn } from '@/app/prototypes/events/components/use-registration-return';
import { saveMeetingDraft } from '@/app/data/meeting-draft';
import type { RegistrationAnswers } from '@/app/data/registration-answer-model';
import type { MeetingAnswers } from '@/app/data/meeting-question-model';

const ANSWERS: RegistrationAnswers = { participation: 'observer', observerPrep: 'home', phone: 'other', hope: 'p1927 hope', recordingAccepted: true };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.onList.mockResolvedValue(null);
});

describe('mastermind: joining keeps the answers for "Change my answers"', () => {
  it('after a join, the form prefill is the answers just sent (not the page-load entry)', async () => {
    h.join.mockResolvedValueOnce('ok');
    const cb = { onRegistered: vi.fn(), onRefused: vi.fn(), onSessionLost: vi.fn() };
    const { result } = renderHook(() => useRegistrationStep({ event: { id: 'e1', slug: 'mm' }, userId: 'u1', full: true, readsWaitlist: true, ...cb } as never));
    expect(result.current.prefill).toBeNull();
    await act(async () => { await result.current.submit(ANSWERS, { prep: 'now' }); });
    expect(result.current.onWaitlist).toBe(true);
    expect(result.current.prefill).toEqual(ANSWERS);
    expect(result.current.prefillPrep).toBe('now');
    expect(cb.onRegistered).not.toHaveBeenCalled();
  });
});

describe('sign-up return on a hidden limited event waits for the places read', () => {
  const night = () => ({
    id: 'ev-1', slug: 'night-1', flow: 'clarity-night', seriesSlug: null, asksMeetingQuestions: true, isHidden: true,
    status: 'published', datetime: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  });
  const MEETING = { linkedin: 'https://www.linkedin.com/in/test-user-1234', frequency: 'hs_weekly', kinds: ['kickoff'], own: [] } as unknown as MeetingAnswers;

  it('does nothing while the count is unknown, then joins the list path once it reads full', () => {
    saveMeetingDraft('night-1', MEETING);
    const meeting = { ask: vi.fn(), keep: vi.fn(), submit: vi.fn().mockResolvedValue(true) };
    const registration = { ask: vi.fn(), askHike: vi.fn(), submit: vi.fn(), submitHike: vi.fn(), keepAnswers: vi.fn(), keepHikeAnswers: vi.fn(), markFilled: vi.fn() };
    const setSearchParams = vi.fn();
    const searchParams = new URLSearchParams('action=rsvp');
    const base = {
      searchParams, setSearchParams, isLoggedIn: true, event: night() as never, loading: false, asksBeforeSeat: true,
      isRsvpd: false, isHostOfEvent: false, registration: registration as never, meeting: meeting as never,
    };
    const { rerender } = renderHook((p: { full: boolean; fullKnown: boolean }) => useRegistrationReturn({ ...base, ...p }), {
      initialProps: { full: false, fullKnown: false },
    });
    expect(setSearchParams, 'the action stays until the count is known').not.toHaveBeenCalled();
    expect(meeting.submit, 'no registration is tried while the count is unknown').not.toHaveBeenCalled();
    rerender({ full: true, fullKnown: true });
    expect(meeting.submit, 'full: never a registration attempt').not.toHaveBeenCalled();
    expect(meeting.keep).toHaveBeenCalledWith(MEETING);
    expect(registration.markFilled).toHaveBeenCalledTimes(1);
    expect(setSearchParams).toHaveBeenCalledTimes(1);
  });
});

describe('sign-up return on a full one-tap event (P1927 Solution 4: the filled line, no toast)', () => {
  const oneTap = () => ({
    id: 'ev-2', slug: 'one-tap-1', flow: 'clarity-night', seriesSlug: null, asksMeetingQuestions: false,
    status: 'published', datetime: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  });
  function run(full: boolean) {
    const registration = { ask: vi.fn(), askHike: vi.fn(), submit: vi.fn(), submitHike: vi.fn(), keepAnswers: vi.fn(), keepHikeAnswers: vi.fn(), markFilled: vi.fn() };
    renderHook(() => useRegistrationReturn({
      searchParams: new URLSearchParams('action=rsvp'), setSearchParams: vi.fn(), isLoggedIn: true, event: oneTap() as never,
      loading: false, asksBeforeSeat: false, isRsvpd: false, isHostOfEvent: false, registration: registration as never, full,
    }));
    return registration;
  }

  it('full: marks the step filled and shows no "Reserve a seat" toast', async () => {
    const { toast } = await import('sonner');
    const registration = run(true);
    expect(registration.markFilled).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('not full: the existing "Reserve a seat" toast, nothing marked filled', async () => {
    const { toast } = await import('sonner');
    const registration = run(false);
    expect(registration.markFilled).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Account created! Click "Reserve a seat" to confirm your spot.');
  });
});
