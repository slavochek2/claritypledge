/** P1927: unit tests for the client modules behind "every limited event has a waiting list". */
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const getPlacesLeftBySlug = vi.fn();
vi.mock('@/app/data/event-waitlist', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/app/data/event-waitlist')>();
  return { ...actual, getPlacesLeftBySlug: (...a: unknown[]) => getPlacesLeftBySlug(...a) };
});
const isEventFull = vi.fn();
vi.mock('@/app/data/events-service', () => ({ eventsService: { isEventFull: (...a: unknown[]) => isEventFull(...a) } }));
const getEventBySlug = vi.fn();
const isUserRsvpd = vi.fn();
vi.mock('@/app/data/api', () => ({
  getEventBySlug: (...a: unknown[]) => getEventBySlug(...a),
  isUserRsvpd: (...a: unknown[]) => isUserRsvpd(...a),
}));
const eventAsksBeforeSeat = vi.fn();
vi.mock('@/app/data/event-registration', () => ({ eventAsksBeforeSeat: (...a: unknown[]) => eventAsksBeforeSeat(...a) }));
vi.mock('@/app/prototypes/events/rsvp-analytics', () => ({ trackPostSignupRsvp: vi.fn().mockResolvedValue(undefined) }));

import { toast } from 'sonner';
import { eventIsFull, eventPlacesLeft } from '@/app/utils/event-places';
import { isFullRefusal, isSeated, rsvpErrorResult } from '@/app/data/rsvp-result';
import { saveWaitlistIntent, takeWaitlistIntent } from '@/app/data/waitlist-intent';
import { DRAFT_TTL_MS } from '@/app/data/registration-draft';
import { limitChanged } from '@/app/data/event-update-changes';
import { JOIN_FAILED_MESSAGE, PAST_JOIN_MESSAGE, joinOutcome } from '@/app/prototypes/events/components/use-registration-step';
import { autoRsvpDestination } from '@/auth/auto-rsvp-destination';
import { RsvpButton } from '@/app/prototypes/events/components/RsvpButton';
import { WAITLIST_BUTTON, WAITLIST_CHANGE_ANSWERS } from '@/app/prototypes/events/components/registration-copy';
import { useEventFullState } from '@/app/prototypes/events/components/use-event-full-state';
import type { EventWithHost } from '@/app/types';

const ev = (o: Record<string, unknown>) => ({ hostId: 'host', attendeeCount: 0, attendees: undefined, ...o }) as never;
const att = (...ids: string[]) => ids.map((profileId) => ({ profileId }));

describe('eventPlacesLeft / eventIsFull', () => {
  it('no limit: null', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: null, hostHasRsvp: false }))).toBeNull();
    expect(eventPlacesLeft(ev({ maxAttendees: 0, hostHasRsvp: false }))).toBeNull();
    expect(eventPlacesLeft(ev({ maxAttendees: undefined }))).toBeNull();
  });
  it('hostHasRsvp true: host is not counted', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 5, attendeeCount: 3, hostHasRsvp: true }))).toBe(3);
  });
  it('hostHasRsvp false: all counted', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 5, attendeeCount: 3, hostHasRsvp: false }))).toBe(2);
  });
  it('attendees array without the host row', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 5, attendees: att('a', 'b') }))).toBe(3);
  });
  it('attendees array with the host row: host never counted', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 5, attendees: att('a', 'host', 'b') }))).toBe(3);
  });
  it('neither hostHasRsvp nor attendees: unknown', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 5, attendeeCount: 5 }))).toBe('unknown');
  });
  it('never below 0', () => {
    expect(eventPlacesLeft(ev({ maxAttendees: 2, attendeeCount: 9, hostHasRsvp: false }))).toBe(0);
    expect(eventPlacesLeft(ev({ maxAttendees: 2, attendeeCount: 0, hostHasRsvp: true }))).toBe(2);
  });
  it('eventIsFull: true at exactly 0 left', () => {
    expect(eventIsFull(ev({ maxAttendees: 2, attendeeCount: 2, hostHasRsvp: false }))).toBe(true);
  });
  it('eventIsFull: false with a place left, no limit, or unknown', () => {
    expect(eventIsFull(ev({ maxAttendees: 3, attendeeCount: 2, hostHasRsvp: false }))).toBe(false);
    expect(eventIsFull(ev({ maxAttendees: null, hostHasRsvp: false }))).toBe(false);
    expect(eventIsFull(ev({ maxAttendees: 2, attendeeCount: 2 }))).toBe(false);
  });
  it('eventIsFull: the host registered does not make it full one place early', () => {
    expect(eventIsFull(ev({ maxAttendees: 2, attendeeCount: 2, hostHasRsvp: true }))).toBe(false);
  });
});

describe('rsvp-result', () => {
  it('isSeated: ok and already only', () => {
    expect(isSeated('ok')).toBe(true);
    expect(isSeated('already')).toBe(true);
    for (const r of ['full', 'cancelled', 'closed', 'not_found', 'failed'] as const) expect(isSeated(r)).toBe(false);
  });
  it('isFullRefusal: by hint', () => {
    expect(isFullRefusal({ hint: 'full' })).toBe(true);
  });
  it('isFullRefusal: by message', () => {
    expect(isFullRefusal({ message: 'this event is full' })).toBe(true);
  });
  it('isFullRefusal: other errors, null and undefined are not', () => {
    expect(isFullRefusal({ message: 'boom', hint: 'other' })).toBe(false);
    expect(isFullRefusal(null)).toBe(false);
    expect(isFullRefusal(undefined)).toBe(false);
  });
  it('rsvpErrorResult: 23505 is already', () => {
    expect(rsvpErrorResult({ code: '23505', message: 'duplicate' })).toBe('already');
  });
  it('rsvpErrorResult: full', () => {
    expect(rsvpErrorResult({ hint: 'full' })).toBe('full');
    expect(rsvpErrorResult({ message: 'this event is full' })).toBe('full');
  });
  it('rsvpErrorResult: removal refusal is closed', () => {
    expect(rsvpErrorResult({ message: 'registration is closed for you on this event' })).toBe('closed');
  });
  it('rsvpErrorResult: anything else is failed', () => {
    expect(rsvpErrorResult({ code: '500', message: 'boom' })).toBe('failed');
  });
  it('rsvpErrorResult: a duplicate wins over a full message', () => {
    expect(rsvpErrorResult({ code: '23505', message: 'this event is full' })).toBe('already');
  });
});

describe('waitlist-intent', () => {
  beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-01T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

  it('take returns true once, then false', () => {
    expect(saveWaitlistIntent('a')).toBe(true);
    expect(takeWaitlistIntent('a')).toBe(true);
    expect(takeWaitlistIntent('a')).toBe(false);
  });
  it('is per slug', () => {
    saveWaitlistIntent('a');
    expect(takeWaitlistIntent('b')).toBe(false);
    expect(takeWaitlistIntent('a')).toBe(true);
  });
  it('expires past the TTL, and is cleared by the failed take', () => {
    saveWaitlistIntent('a');
    vi.setSystemTime(Date.now() + DRAFT_TTL_MS + 1);
    expect(takeWaitlistIntent('a')).toBe(false);
    expect(localStorage.getItem('cp:waitlist-intent:a')).toBeNull();
  });
  it('is valid just inside the TTL', () => {
    saveWaitlistIntent('a');
    vi.setSystemTime(Date.now() + DRAFT_TTL_MS - 1);
    expect(takeWaitlistIntent('a')).toBe(true);
  });
  it('nothing saved: false', () => {
    expect(takeWaitlistIntent('a')).toBe(false);
  });
  it('garbage value: false', () => {
    localStorage.setItem('cp:waitlist-intent:a', 'not-a-number');
    expect(takeWaitlistIntent('a')).toBe(false);
  });
  it('a time in the future: false', () => {
    localStorage.setItem('cp:waitlist-intent:a', String(Date.now() + 60_000));
    expect(takeWaitlistIntent('a')).toBe(false);
  });
});

describe('limitChanged', () => {
  it('no max_attendees key: false', () => {
    expect(limitChanged({ title: 'x' }, { max_attendees: 5 })).toBe(false);
  });
  it('unchanged: false', () => {
    expect(limitChanged({ max_attendees: 8 }, { max_attendees: 8 })).toBe(false);
  });
  it("'8' vs 8: false", () => {
    expect(limitChanged({ max_attendees: '8' }, { max_attendees: 8 })).toBe(false);
  });
  it('null vs blank string: false', () => {
    expect(limitChanged({ max_attendees: '' }, { max_attendees: null })).toBe(false);
  });
  it('changed: true', () => {
    expect(limitChanged({ max_attendees: 9 }, { max_attendees: 8 })).toBe(true);
  });
  it('removed (number to null): true', () => {
    expect(limitChanged({ max_attendees: null }, { max_attendees: 8 })).toBe(true);
  });
  it('limit added (null to number): true', () => {
    expect(limitChanged({ max_attendees: 8 }, { max_attendees: null })).toBe(true);
  });
  it('before unknown (null): true', () => {
    expect(limitChanged({ max_attendees: 8 }, null)).toBe(true);
  });
});

describe('joinOutcome', () => {
  const page = () => ({ onClosed: vi.fn(), onRefused: vi.fn() });
  beforeEach(() => { vi.mocked(toast.error).mockClear(); });

  it.each(['ok', 'already'] as const)('%s: listed, nothing called', (r) => {
    const p = page();
    expect(joinOutcome(r, p)).toBe('listed');
    expect(p.onClosed).not.toHaveBeenCalled();
    expect(p.onRefused).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
  it.each(['registered', 'not_full'] as const)('%s: register, nothing called', (r) => {
    const p = page();
    expect(joinOutcome(r, p)).toBe('register');
    expect(p.onClosed).not.toHaveBeenCalled();
    expect(p.onRefused).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
  it('closed: done, onClosed called', () => {
    const p = page();
    expect(joinOutcome('closed', p)).toBe('done');
    expect(p.onClosed).toHaveBeenCalledTimes(1);
    expect(p.onRefused).not.toHaveBeenCalled();
  });
  it('closed without an onClosed callback: still done', () => {
    expect(joinOutcome('closed', { onRefused: vi.fn() })).toBe('done');
  });
  it('cancelled: done, onRefused(cancelled)', () => {
    const p = page();
    expect(joinOutcome('cancelled', p)).toBe('done');
    expect(p.onRefused).toHaveBeenCalledWith('cancelled');
    expect(p.onClosed).not.toHaveBeenCalled();
  });
  it('past: done, the past toast', () => {
    const p = page();
    expect(joinOutcome('past', p)).toBe('done');
    expect(toast.error).toHaveBeenCalledWith(PAST_JOIN_MESSAGE);
    expect(p.onClosed).not.toHaveBeenCalled();
    expect(p.onRefused).not.toHaveBeenCalled();
  });
  it.each(['failed', 'not_found', 'now_only'] as const)('%s: retry with the failed toast', (r) => {
    const p = page();
    expect(joinOutcome(r, p)).toBe('retry');
    expect(toast.error).toHaveBeenCalledWith(JOIN_FAILED_MESSAGE);
    expect(p.onClosed).not.toHaveBeenCalled();
    expect(p.onRefused).not.toHaveBeenCalled();
  });
});

describe('autoRsvpDestination onFull', () => {
  const SLUG = 'my-event';
  const PAGE = `/events/${SLUG}?action=rsvp`;
  const CONFIRM = `/events/${SLUG}/confirm`;
  beforeEach(() => {
    [getEventBySlug, isUserRsvpd, eventAsksBeforeSeat].forEach((m) => m.mockReset());
    getEventBySlug.mockResolvedValue({ id: 'e1', slug: SLUG });
    eventAsksBeforeSeat.mockResolvedValue(false);
  });

  it('full: onFull(event) called, destination is the event page', async () => {
    const onFull = vi.fn().mockResolvedValue(undefined);
    const dest = await autoRsvpDestination(SLUG, 'src', async () => 'full' as const, vi.fn(), undefined, undefined, onFull);
    expect(dest).toBe(PAGE);
    expect(onFull).toHaveBeenCalledTimes(1);
    expect(onFull).toHaveBeenCalledWith({ id: 'e1', slug: SLUG });
  });
  it('full without onFull: event page, no throw', async () => {
    expect(await autoRsvpDestination(SLUG, 'src', async () => 'full' as const, vi.fn())).toBe(PAGE);
  });
  it.each(['ok', 'already'] as const)('%s: confirm, onFull not called', async (r) => {
    const onFull = vi.fn();
    expect(await autoRsvpDestination(SLUG, 'src', async () => r, vi.fn(), undefined, undefined, onFull)).toBe(CONFIRM);
    expect(onFull).not.toHaveBeenCalled();
  });
  it.each(['cancelled', 'closed', 'failed'] as const)('%s: event page, onFull not called', async (r) => {
    const onFull = vi.fn();
    expect(await autoRsvpDestination(SLUG, 'src', async () => r, vi.fn(), undefined, undefined, onFull)).toBe(PAGE);
    expect(onFull).not.toHaveBeenCalled();
  });
});

describe('RsvpButton waiting list', () => {
  const base = { isPast: false, loading: false, onRsvp: vi.fn(), asksBeforeSeat: false, placesLeft: null, trigger: 'card' as const };
  const list = (o: Record<string, unknown> = {}) => ({ onList: false, filled: false, leaving: false, onLeave: vi.fn(), ...o });

  it('full with waitlistOpen: enabled "Join the waiting list"', () => {
    render(<RsvpButton {...base} isFull waitlistOpen />);
    const b = screen.getByTestId('rsvp-button');
    expect(b).toHaveTextContent(WAITLIST_BUTTON);
    expect(b).toBeEnabled();
  });
  it('full without waitlistOpen: the old disabled "Event Full"', () => {
    render(<RsvpButton {...base} isFull />);
    const b = screen.getByTestId('rsvp-button');
    expect(b).toHaveTextContent('Event Full');
    expect(b).toBeDisabled();
  });
  it('tapping the join button calls onRsvp with the trigger', () => {
    const onRsvp = vi.fn();
    render(<RsvpButton {...base} onRsvp={onRsvp} isFull waitlistOpen />);
    fireEvent.click(screen.getByTestId('rsvp-button'));
    expect(onRsvp).toHaveBeenCalledWith('card');
  });
  it('on the list: waitlist-joined shown, join button gone', () => {
    render(<RsvpButton {...base} isFull waitlistOpen waitlist={list({ onList: true })} />);
    expect(screen.getByTestId('waitlist-joined')).toBeInTheDocument();
    expect(screen.queryByTestId('rsvp-button')).toBeNull();
  });
  it('on the list with onChange: the change button calls it', () => {
    const onChange = vi.fn();
    render(<RsvpButton {...base} isFull waitlistOpen waitlist={list({ onList: true, onChange })} />);
    const b = screen.getByTestId('waitlist-change-answers');
    expect(b).toHaveTextContent(WAITLIST_CHANGE_ANSWERS);
    fireEvent.click(b);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
  it('on the list without onChange: no change link', () => {
    render(<RsvpButton {...base} isFull waitlistOpen waitlist={list({ onList: true })} />);
    expect(screen.queryByTestId('waitlist-change-answers')).toBeNull();
  });
  it('leave is offered and calls onLeave', () => {
    const onLeave = vi.fn();
    render(<RsvpButton {...base} isFull waitlistOpen waitlist={list({ onList: true, onLeave })} />);
    fireEvent.click(screen.getByTestId('waitlist-leave'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
  it('card_bottom with questions, full: the repeat joins the list', () => {
    render(<RsvpButton {...base} trigger="card_bottom" asksBeforeSeat isFull waitlistOpen />);
    expect(screen.getByTestId('rsvp-button-repeat')).toHaveTextContent(WAITLIST_BUTTON);
  });
});

describe('useEventFullState', () => {
  const event = (o: Record<string, unknown> = {}) => ({ id: 'e1', slug: 'e-one', hostId: 'host', isHidden: false, maxAttendees: 5, attendeeCount: 5, hostHasRsvp: false, attendees: [], ...o }) as unknown as EventWithHost;
  const opts = { isRsvpd: false, isHostOfEvent: false };
  beforeEach(() => { getPlacesLeftBySlug.mockReset(); isEventFull.mockReset(); isEventFull.mockReturnValue(false); });

  it('no limit: not limited, null places, not full, no server read', () => {
    const { result } = renderHook(() => useEventFullState(event({ maxAttendees: null, isHidden: true }), opts));
    expect(result.current.limited).toBe(false);
    expect(result.current.placesLeft).toBeNull();
    expect(result.current.full).toBe(false);
    expect(getPlacesLeftBySlug).not.toHaveBeenCalled();
  });
  it('no event: not limited', () => {
    const { result } = renderHook(() => useEventFullState(null, opts));
    expect(result.current.limited).toBe(false);
    expect(result.current.full).toBe(false);
  });
  it('public limited event: full comes from eventsService.isEventFull, no server read', () => {
    isEventFull.mockReturnValue(true);
    const e = event({ attendeeCount: 3 });
    const { result } = renderHook(() => useEventFullState(e, opts));
    expect(result.current.limited).toBe(true);
    expect(result.current.full).toBe(true);
    expect(isEventFull).toHaveBeenCalledWith(e);
    expect(result.current.placesLeft).toBe(2);
    expect(getPlacesLeftBySlug).not.toHaveBeenCalled();
  });
  it('public limited event with a place: not full', () => {
    const { result } = renderHook(() => useEventFullState(event(), opts));
    expect(result.current.full).toBe(false);
  });
  it('hidden limited event, stranger: one server read, unknown until it resolves, then the number', async () => {
    let resolve!: (n: number) => void;
    getPlacesLeftBySlug.mockReturnValue(new Promise<number>((r) => { resolve = r; }));
    const e = event({ isHidden: true });
    const { result } = renderHook(() => useEventFullState(e, opts));
    expect(result.current.placesLeft).toBe('unknown');
    expect(result.current.full).toBe(false);
    await act(async () => { resolve(4); });
    expect(result.current.placesLeft).toBe(4);
    expect(result.current.full).toBe(false);
    expect(getPlacesLeftBySlug).toHaveBeenCalledTimes(1);
    expect(getPlacesLeftBySlug).toHaveBeenCalledWith('e-one');
    expect(isEventFull).not.toHaveBeenCalled();
  });
  it('hidden limited event, server says 0: full', async () => {
    getPlacesLeftBySlug.mockResolvedValue(0);
    const e = event({ isHidden: true });
    const { result } = renderHook(() => useEventFullState(e, opts));
    await waitFor(() => expect(result.current.placesLeft).toBe(0));
    expect(result.current.full).toBe(true);
  });
  it('hidden limited event, server error (null): placesLeft null, not full', async () => {
    getPlacesLeftBySlug.mockResolvedValue(null);
    const e = event({ isHidden: true });
    const { result } = renderHook(() => useEventFullState(e, opts));
    await waitFor(() => expect(result.current.placesLeft).toBeNull());
    expect(result.current.full).toBe(false);
  });
  it('hidden, registered: no server read', () => {
    renderHook(() => useEventFullState(event({ isHidden: true }), { isRsvpd: true, isHostOfEvent: false }));
    expect(getPlacesLeftBySlug).not.toHaveBeenCalled();
  });
  it('hidden, host: no server read', () => {
    renderHook(() => useEventFullState(event({ isHidden: true }), { isRsvpd: false, isHostOfEvent: true }));
    expect(getPlacesLeftBySlug).not.toHaveBeenCalled();
  });
  it('markRefusedFull sets refusedFull and full', () => {
    const e = event({ attendeeCount: 0 });
    const { result } = renderHook(() => useEventFullState(e, opts));
    expect(result.current.refusedFull).toBe(false);
    expect(result.current.full).toBe(false);
    act(() => result.current.markRefusedFull());
    expect(result.current.refusedFull).toBe(true);
    expect(result.current.full).toBe(true);
  });
  it('a new event object clears refusedFull', () => {
    const first = event({ attendeeCount: 0 });
    const { result, rerender } = renderHook(({ e }) => useEventFullState(e, opts), { initialProps: { e: first } });
    act(() => result.current.markRefusedFull());
    expect(result.current.refusedFull).toBe(true);
    rerender({ e: { ...first } });
    expect(result.current.refusedFull).toBe(false);
    expect(result.current.full).toBe(false);
  });
  it('markRefusedFull on an event without a limit is not full', () => {
    const e = event({ maxAttendees: null });
    const { result } = renderHook(() => useEventFullState(e, opts));
    act(() => result.current.markRefusedFull());
    expect(result.current.full).toBe(false);
  });
});
