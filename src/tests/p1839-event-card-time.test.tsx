/**
 * P1839: the event card shows an in-person event in the event's own time, and an online event in the
 * visitor's time with the host's time beside it when the two differ. "Today" follows the time shown.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { EventWithHost } from '@/app/types';
import { EventCard } from '@/app/prototypes/events/components/EventCard';
import { getEventTimeDisplay } from '@/app/prototypes/events/event-time-display';
import { formatDateShort, formatTime } from '@/app/prototypes/events/utils';

const HOME_TZ = process.env.TZ;

function makeEvent(over: Partial<EventWithHost>): EventWithHost {
  return {
    id: 'ev-1', slug: 'walk', title: 'Walk', description: '', durationMinutes: 60,
    datetime: '2026-12-17T02:00:00Z', // 09:00 in Bangkok, 03:00 in Berlin, Dec 16 21:00 in New York
    timezone: 'Asia/Bangkok', location: 'Some Park', meetingMode: 'in_person', status: 'upcoming',
    hostId: 'h', hostName: 'Host', hostSlug: 'host', createdAt: '2026-12-01T00:00:00Z', ...over,
  } as EventWithHost;
}

/** The real zone of the process, so the old code (which formats with no zone) is judged by the same rule. */
function visitorIn(tz: string) {
  process.env.TZ = tz;
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
}

function timeLine(event: EventWithHost): string {
  render(<MemoryRouter><EventCard event={event} /></MemoryRouter>);
  return (screen.getByTestId('event-card-time').textContent ?? '').replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (HOME_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = HOME_TZ;
});

describe('P1839 event card time', () => {
  it('in-person: the event\'s own time and date, wherever the visitor is', () => {
    visitorIn('Europe/Berlin');
    expect(timeLine(makeEvent({}))).toBe('Thu, Dec 17 at 09:00 (UTC+7 Bangkok)');
    cleanup();
    visitorIn('America/New_York');
    expect(timeLine(makeEvent({}))).toBe('Thu, Dec 17 at 09:00 (UTC+7 Bangkok)');
  });

  it('in-person, for a visitor whose clock agrees: the time alone', () => {
    for (const tz of ['Asia/Bangkok', 'Asia/Jakarta']) {
      visitorIn(tz);
      expect(timeLine(makeEvent({}))).toBe('Thu, Dec 17 at 09:00');
      cleanup();
    }
  });

  it('a broken date prints one bad line instead of crashing the list', () => {
    expect(timeLine(makeEvent({ datetime: 'not a date' }))).toContain('Invalid Date');
  });

  it('online with another host offset: the visitor\'s time, then the host\'s', () => {
    visitorIn('Europe/Berlin');
    expect(timeLine(makeEvent({ meetingMode: 'online_cp', location: '' })))
      .toBe('Thu, Dec 17 at 03:00 your time (09:00 Bangkok, host time)');
  });

  it('online on another day for the host: the host part names the day', () => {
    visitorIn('America/New_York');
    expect(timeLine(makeEvent({ meetingMode: 'online_cp', location: '' })))
      .toBe('Wed, Dec 16 at 21:00 your time (09:00 Thu Bangkok, host time)');
  });

  it('online with the same offset: one time, no label', () => {
    visitorIn('Asia/Bangkok');
    expect(timeLine(makeEvent({ meetingMode: 'online_cp', location: '', timezone: 'Asia/Jakarta' })))
      .toBe('Thu, Dec 17 at 09:00');
  });

  it('Today and Tomorrow are counted in the zone of the time shown', () => {
    // 20:00 on Dec 16 in Berlin is already 02:00 on Dec 17 in Bangkok, the day of the walk.
    vi.setSystemTime(new Date('2026-12-16T19:00:00Z'));
    visitorIn('Europe/Berlin');
    expect(timeLine(makeEvent({}))).toBe('Today at 09:00 (UTC+7 Bangkok)');
    cleanup();
    expect(timeLine(makeEvent({ datetime: '2026-12-18T02:00:00Z' }))).toBe('Tomorrow at 09:00 (UTC+7 Bangkok)');
    cleanup();
    expect(timeLine(makeEvent({ meetingMode: 'online_cp', location: '' })))
      .toBe('Tomorrow at 03:00 your time (09:00 Bangkok, host time)');
  });

  it('a missing or broken event zone falls back to the visitor\'s time', () => {
    visitorIn('Europe/Berlin');
    expect(timeLine(makeEvent({ timezone: null as unknown as string }))).toBe('Thu, Dec 17 at 03:00');
    cleanup();
    expect(timeLine(makeEvent({ timezone: 'Not/AZone' }))).toBe('Thu, Dec 17 at 03:00');
  });

  it('callers that pass no zone still get the visitor\'s own day and time', () => {
    vi.setSystemTime(new Date('2026-12-31T21:00:00Z')); // 22:00 in Berlin, the last evening of the year
    visitorIn('Europe/Berlin');
    const at = (iso: string) => `${formatDateShort(new Date(iso))} ${formatTime(new Date(iso))}`;
    expect(at('2026-12-31T22:30:00Z')).toBe('Today 23:30');
    expect(at('2026-12-31T23:30:00Z')).toBe('Tomorrow 00:30');
    expect(at('2027-01-01T23:30:00Z')).toBe('Sat, Jan 2 00:30');
    expect(at('2026-12-30T12:00:00Z')).toBe('Wed, Dec 30 13:00');
  });

  it('the card and the event page use the same zone for the same event', () => {
    visitorIn('Europe/Berlin');
    const page = getEventTimeDisplay(new Date('2026-12-17T02:00:00Z'), { hostTz: 'Asia/Bangkok', isOnline: false });
    expect(page.dateLong).toBe('Thursday, December 17, 2026');
    expect(page.timeStart).toBe('9:00 AM');
    expect(page.label).toBe('UTC+7 Bangkok');
    expect(timeLine(makeEvent({}))).toBe('Thu, Dec 17 at 09:00 (UTC+7 Bangkok)');
  });
});
