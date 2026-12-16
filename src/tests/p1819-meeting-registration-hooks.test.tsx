/**
 * P1819: the meeting-registration hooks. useMeetingRegistration (signed out / signed in / ask), the
 * useRegistrationReturn meeting branch, and meetingHostLine.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@/app/data/meeting-registration', () => ({
  registerWithMeetingAnswers: vi.fn(),
  myProfileHasLinkedin: vi.fn(),
  getMeetingAnswersForHost: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { toast } from 'sonner';
import { registerWithMeetingAnswers, myProfileHasLinkedin } from '@/app/data/meeting-registration';
import { readMeetingDraft, saveMeetingDraft } from '@/app/data/meeting-draft';
import { useMeetingRegistration } from '@/app/prototypes/events/components/use-meeting-registration';
import { useRegistrationReturn } from '@/app/prototypes/events/components/use-registration-return';
import { meetingHostLine } from '@/app/prototypes/events/components/use-meeting-answers-for-host';
import type { MeetingAnswers } from '@/app/data/meeting-question-model';

const registerMock = vi.mocked(registerWithMeetingAnswers);
const hasLinkedinMock = vi.mocked(myProfileHasLinkedin);

const ANSWERS: MeetingAnswers = { linkedin: 'https://www.linkedin.com/in/some-person', frequency: 'hs_weekly', kinds: ['hiring', 'post_mortem'], own: ['Board prep'] };
const EVENT = { id: 'ev-1', slug: 'night-1' };

function setup(userId: string | undefined) {
  const cb = { onRegistered: vi.fn(), onRefused: vi.fn(), onClosed: vi.fn(), onSessionLost: vi.fn(), onSignIn: vi.fn() };
  const hook = renderHook(() => useMeetingRegistration({ event: EVENT, userId, ...cb }));
  return { ...hook, cb };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('useMeetingRegistration.submit signed out', () => {
  it('saves the draft, calls onSignIn, returns true', async () => {
    const { result, cb } = setup(undefined);
    let sent: boolean | undefined;
    await act(async () => { sent = await result.current.submit(ANSWERS); });
    expect(sent).toBe(true);
    expect(readMeetingDraft(EVENT.slug)).toEqual(ANSWERS);
    expect(cb.onSignIn).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('when storage throws: toast.error and onSignIn still called', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const { result, cb } = setup(undefined);
    let sent: boolean | undefined;
    await act(async () => { sent = await result.current.submit(ANSWERS); });
    expect(sent).toBe(true);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(cb.onSignIn).toHaveBeenCalledTimes(1);
  });
});

describe('useMeetingRegistration.submit signed in', () => {
  it.each(['ok', 'already'] as const)('%s calls onRegistered and closes the form', async (res) => {
    registerMock.mockResolvedValue(res);
    const { result, cb } = setup('u1');
    let sent: boolean | undefined;
    await act(async () => { sent = await result.current.submit(ANSWERS); });
    expect(sent).toBe(true);
    expect(cb.onRegistered).toHaveBeenCalledTimes(1);
    expect(result.current.asking).toBe(false);
    expect(registerMock).toHaveBeenCalledWith(EVENT, 'u1', ANSWERS);
  });

  it('invalid kinds reopens the form with the kinds question marked and answers kept', async () => {
    registerMock.mockResolvedValue({ invalid: 'kinds' });
    const { result, cb } = setup('u1');
    await act(async () => { await result.current.submit(ANSWERS); });
    expect(result.current.asking).toBe(true);
    expect(result.current.serverInvalid).toBe('kinds');
    expect(result.current.prefill).toEqual(ANSWERS);
    expect(cb.onRegistered).not.toHaveBeenCalled();
  });

  it('a second submit clears the last refusal first, so the same one is shown again', async () => {
    registerMock.mockResolvedValueOnce({ invalid: 'kinds' });
    const { result } = setup('u1');
    await act(async () => { await result.current.submit(ANSWERS); });
    let release: (v: { invalid: 'kinds' }) => void = () => {};
    registerMock.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    let second: Promise<boolean> | undefined;
    act(() => { second = result.current.submit(ANSWERS); });
    expect(result.current.serverInvalid).toBeNull();
    await act(async () => { release({ invalid: 'kinds' }); await second; });
    expect(result.current.serverInvalid).toBe('kinds');
  });

  it('invalid linkedin makes the form ask for LinkedIn', async () => {
    registerMock.mockResolvedValue({ invalid: 'linkedin' });
    hasLinkedinMock.mockResolvedValue(true);
    const { result } = setup('u1');
    await act(async () => { await result.current.ask(); });
    expect(result.current.asksLinkedin).toBe(false);
    await act(async () => { await result.current.submit(ANSWERS); });
    expect(result.current.asksLinkedin).toBe(true);
    expect(result.current.serverInvalid).toBe('linkedin');
  });

  it('full calls onRefused("full")', async () => {
    registerMock.mockResolvedValue('full');
    const { result, cb } = setup('u1');
    await act(async () => { await result.current.submit(ANSWERS); });
    expect(cb.onRefused).toHaveBeenCalledWith('full');
    expect(result.current.asking).toBe(false);
  });

  it('closed calls onClosed', async () => {
    registerMock.mockResolvedValue('closed');
    const { result, cb } = setup('u1');
    await act(async () => { await result.current.submit(ANSWERS); });
    expect(cb.onClosed).toHaveBeenCalledTimes(1);
  });

  it('failed toasts and returns false', async () => {
    registerMock.mockResolvedValue('failed');
    const { result, cb } = setup('u1');
    let sent: boolean | undefined;
    await act(async () => { sent = await result.current.submit(ANSWERS); });
    expect(sent).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(cb.onRegistered).not.toHaveBeenCalled();
  });
});

describe('useMeetingRegistration.ask', () => {
  it('signed in uses myProfileHasLinkedin: true means LinkedIn is not asked', async () => {
    hasLinkedinMock.mockResolvedValue(true);
    const { result } = setup('u1');
    await act(async () => { await result.current.ask(); });
    expect(result.current.asking).toBe(true);
    expect(result.current.asksLinkedin).toBe(false);
  });

  it('signed in with no LinkedIn on file asks for it', async () => {
    hasLinkedinMock.mockResolvedValue(false);
    const { result } = setup('u1');
    await act(async () => { await result.current.ask(); });
    expect(result.current.asksLinkedin).toBe(true);
  });

  it('two ask() calls without awaiting read the profile once', async () => {
    let release: (v: boolean) => void = () => {};
    hasLinkedinMock.mockImplementation(() => new Promise<boolean>((r) => { release = r; }));
    const { result } = setup('u1');
    await act(async () => {
      const a = result.current.ask();
      const b = result.current.ask();
      release(true);
      await Promise.all([a, b]);
    });
    expect(hasLinkedinMock).toHaveBeenCalledTimes(1);
  });
});

describe('useRegistrationReturn meeting branch', () => {
  const futureEvent = () => ({
    id: 'ev-1', slug: 'night-1', flow: 'clarity-night', seriesSlug: null, asksMeetingQuestions: true,
    status: 'published', datetime: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
  });

  function run() {
    const meeting = { ask: vi.fn(), keep: vi.fn(), submit: vi.fn().mockResolvedValue(true) };
    const registration = { ask: vi.fn(), askHike: vi.fn(), submit: vi.fn(), submitHike: vi.fn(), keepAnswers: vi.fn(), keepHikeAnswers: vi.fn(), markFilled: vi.fn() };
    const setSearchParams = vi.fn();
    renderHook(() => useRegistrationReturn({
      searchParams: new URLSearchParams('action=rsvp'),
      setSearchParams,
      isLoggedIn: true,
      event: futureEvent() as never,
      loading: false,
      asksBeforeSeat: true,
      isRsvpd: false,
      isHostOfEvent: false,
      registration: registration as never,
      meeting: meeting as never,
    }));
    return { meeting, registration, setSearchParams };
  }

  it('with a saved draft: keep and submit are called with it', () => {
    saveMeetingDraft('night-1', ANSWERS);
    const { meeting, registration } = run();
    expect(meeting.keep).toHaveBeenCalledWith(ANSWERS);
    expect(meeting.submit).toHaveBeenCalledWith(ANSWERS);
    expect(meeting.ask).not.toHaveBeenCalled();
    expect(registration.ask).not.toHaveBeenCalled();
  });

  it('with no draft: meeting.ask is called', () => {
    const { meeting } = run();
    expect(meeting.ask).toHaveBeenCalledTimes(1);
    expect(meeting.submit).not.toHaveBeenCalled();
    expect(meeting.keep).not.toHaveBeenCalled();
  });

  it('a failed automatic submit reopens the form with the answers', async () => {
    saveMeetingDraft('night-1', ANSWERS);
    const meeting = { ask: vi.fn(), keep: vi.fn(), submit: vi.fn().mockResolvedValue(false) };
    renderHook(() => useRegistrationReturn({
      searchParams: new URLSearchParams('action=rsvp'), setSearchParams: vi.fn(), isLoggedIn: true,
      event: futureEvent() as never, loading: false, asksBeforeSeat: true, isRsvpd: false, isHostOfEvent: false,
      registration: {} as never, meeting: meeting as never,
    }));
    await vi.waitFor(() => expect(meeting.ask).toHaveBeenCalledWith(ANSWERS));
  });
});

describe('meetingHostLine', () => {
  const row = { profileId: 'p', linkedinUrl: 'https://www.linkedin.com/in/x-y', kinds: ['hiring', 'post_mortem'], own: ['Board prep'] };
  it('names the listed meetings and the own ones', () => {
    expect(meetingHostLine({ ...row, frequency: 'hs_few_yearly' })).toBe('High-stakes meetings a few times a year · Hiring, Post-mortem, Board prep');
  });
  it('never', () => {
    expect(meetingHostLine({ ...row, frequency: 'hs_never', kinds: [], own: [] })).toBe('Never leads high-stakes meetings');
  });
  it('an answer from the earlier form says it was about all meetings', () => {
    expect(meetingHostLine({ ...row, frequency: 'weekly', own: [] })).toBe('All meetings weekly (earlier form) · Hiring decision, Post-mortem');
  });
});
