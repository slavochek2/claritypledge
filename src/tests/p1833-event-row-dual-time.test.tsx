/**
 * P1833: an online event (meetingMode set, no meeting link) shows visitor time + host time in list rows.
 */
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { EventWithHost } from '@/app/types';
import { EventRowCompact } from '@/app/components/shared/EventRowCompact';

function mockVisitorTz(tz: string) {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone: tz,
  } as Intl.ResolvedDateTimeFormatOptions);
}

function makeEvent(over: Partial<EventWithHost>): EventWithHost {
  return {
    id: 'event-id-1',
    slug: 'roundtable',
    title: 'Roundtable',
    description: '',
    datetime: '2026-12-12T07:00:00Z', // 2:00 PM Bangkok, 8:00 AM Berlin
    durationMinutes: 60,
    timezone: 'Asia/Bangkok',
    location: '',
    hostId: 'host-id-1',
    createdAt: '2026-12-01T00:00:00Z',
    status: 'upcoming',
    hostName: 'Host',
    hostSlug: 'host',
    ...over,
  } as EventWithHost;
}

function renderRow(event: EventWithHost) {
  return render(
    <MemoryRouter>
      <EventRowCompact event={event} role="none" />
    </MemoryRouter>,
  );
}

describe('EventRowCompact dual time (P1833)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('meetingMode online_cp with no location: visitor time then host time', () => {
    mockVisitorTz('Europe/Berlin');
    renderRow(makeEvent({ meetingMode: 'online_cp' }));
    const { container } = renderRow(makeEvent({ meetingMode: 'online_cp' }));
    expect(container.textContent).toContain('Dec 12, 8:00 AM your time (2:00 PM Bangkok, host time)');
  });

  it('in-person event with no host timezone shows browser-local time, not Los Angeles', () => {
    mockVisitorTz('Europe/Berlin');
    renderRow(makeEvent({ location: 'Some Cafe', timezone: null as unknown as string }));
    expect(screen.getByText('Dec 12, 8:00 AM')).toBeTruthy();
  });

  it('invalid host timezone does not crash the row', () => {
    mockVisitorTz('Europe/Berlin');
    const { container } = renderRow(makeEvent({ meetingMode: 'online_cp', timezone: 'Not/AZone' }));
    expect(container.textContent).toContain('Dec 12, 8:00 AM Berlin time');
  });

  it('in-person event shows host time with no host part', () => {
    mockVisitorTz('Europe/Berlin');
    renderRow(makeEvent({ location: 'Some Cafe, Bangkok' }));
    expect(screen.getByText('Dec 12, 2:00 PM')).toBeTruthy();
  });
});
