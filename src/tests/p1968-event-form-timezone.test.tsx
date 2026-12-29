// @vitest-environment jsdom
/**
 * P1968: the event form's date and time belong to the timezone the host chose, not the browser's. Every case runs with the
 * browser's clock in Bangkok (UTC+7), as in the report: 15:00 Paris was stored as 9:00 Paris.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const svc = vi.hoisted(() => ({ getEventBySlug: vi.fn(), getEventGroupChatUrl: vi.fn(), updateEvent: vi.fn(), createEvent: vi.fn() }));
vi.mock('@/auth', () => ({
  useAuth: () => ({ user: { id: 'host-1' }, session: { user: { id: 'host-1' } }, isLoading: false, sessionChecked: true }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/data/events-service', () => ({ eventsService: svc }));
vi.mock('@/app/data/organizations-service', () => ({
  organizationsService: {
    getOrganizationBySlug: vi.fn().mockResolvedValue(null),
    listPublicOrganizations: vi.fn().mockResolvedValue([]),
    getMyMembership: vi.fn().mockResolvedValue(null),
  },
}));

import { CreateEvent } from '@/app/prototypes/events/components/CreateEvent';
import { EditEvent } from '@/app/prototypes/events/components/EditEvent';
import { clockIn, momentAt, timezoneLabel } from '@/app/prototypes/events/event-time';

const LONG = 'A long enough description for the form to accept it.';
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const zone = () => screen.getAllByRole('combobox').find((s) => [...(s as HTMLSelectElement).options].some((o) => o.value === 'Europe/Paris')) as HTMLSelectElement;
const set = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

const stored = (over: Record<string, unknown> = {}) => ({
  id: 'ev-1', slug: 'walk', title: 'Evening walk talk', description: LONG, datetime: '2099-01-10T14:00:00+00:00', timezone: 'Europe/Paris',
  durationMinutes: 120, location: 'Somewhere nice', meetingMode: 'in_person', maxAttendees: 12, hostId: 'host-1', hasGroupChat: false,
  preparationEnabled: true, statementTag: null, ...over,
});

const open = (url: string) => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes>
      <Route path="/events/new" element={<CreateEvent />} />
      <Route path="/events/:slug/edit" element={<EditEvent />} />
    </Routes>
  </MemoryRouter>,
);

async function openEdit(over: Record<string, unknown> = {}) {
  svc.getEventBySlug.mockResolvedValue(stored(over));
  open('/events/walk/edit');
  await waitFor(() => expect(field('title').value).toBe('Evening walk talk'));
}

async function save() {
  fireEvent.click(screen.getByRole('button', { name: /save|update/i }));
  await waitFor(() => expect(svc.updateEvent).toHaveBeenCalledTimes(1));
  return svc.updateEvent.mock.calls[0]?.[1] as { datetime: string; timezone: string };
}

beforeAll(() => { vi.stubEnv('TZ', 'Asia/Bangkok'); });
beforeEach(() => {
  vi.clearAllMocks();
  svc.getEventGroupChatUrl.mockResolvedValue(null);
  svc.updateEvent.mockResolvedValue(true);
  svc.createEvent.mockResolvedValue({ slug: 'new-one' });
});
afterEach(cleanup);

it('control: the browser clock really is in Bangkok', () => {
  expect(new Date('2099-01-10T14:00:00Z').getHours()).toBe(21);
});

describe('create', () => {
  const publish = async (date: string, time: string, timezone: string) => {
    open('/events/new');
    set(field('title'), 'Evening walk talk');
    set(field('description'), LONG);
    set(field('location'), 'Park');
    set(zone(), timezone);
    set(field('date'), date);
    set(field('time'), time);
    fireEvent.click(screen.getByRole('button', { name: 'Publish Event' }));
  };

  it.each([
    ['winter', '2099-01-10', '2099-01-10T14:00:00.000Z'],
    ['summer', '2099-07-10', '2099-07-10T13:00:00.000Z'],
  ])('15:00 in Paris is stored as 15:00 in Paris (%s)', async (_season, date, moment) => {
    await publish(date, '15:00', 'Europe/Paris');
    await waitFor(() => expect(svc.createEvent).toHaveBeenCalledTimes(1));
    expect(svc.createEvent.mock.calls[0]?.[0]).toMatchObject({ datetime: moment, timezone: 'Europe/Paris' });
  });

  it('"in the future" is judged in the chosen timezone', async () => {
    // An hour ago in Paris reads as hours ahead or behind on the browser's own clock.
    const past = clockIn(Date.now() - 60 * 60_000, 'America/Los_Angeles');
    await publish(past.date, past.time, 'America/Los_Angeles');
    expect(await screen.findByText('Event must be now or in the future')).toBeInTheDocument();
    expect(svc.createEvent).not.toHaveBeenCalled();
  });

  it('the earliest date is today in the chosen timezone', () => {
    open('/events/new');
    set(zone(), 'Pacific/Midway');
    expect(field('date').min).toBe(clockIn(Date.now(), 'Pacific/Midway').date);
    set(zone(), 'Pacific/Auckland');
    expect(field('date').min).toBe(clockIn(Date.now(), 'Pacific/Auckland').date);
  });

  it("a duplicate keeps the original's clock time", async () => {
    svc.getEventBySlug.mockResolvedValue(stored());
    open('/events/new?from=walk');
    await waitFor(() => expect(field('title').value).toBe('Evening walk talk'));
    expect(field('time').value).toBe('15:00');
  });
});

describe('edit', () => {
  it("shows the clock in the event's timezone, also when the browser is already on the next day", async () => {
    await openEdit({ datetime: '2099-01-10T21:30:00+00:00' });
    expect([field('date').value, field('time').value]).toEqual(['2099-01-10', '22:30']);
  });

  it('an untouched start is saved exactly as stored', async () => {
    await openEdit({ datetime: '2099-01-10T14:00:30+00:00' });
    set(field('title'), 'Evening walk and talk');
    expect(await save()).toMatchObject({ datetime: '2099-01-10T14:00:30+00:00', timezone: 'Europe/Paris' });
  });

  it('an event already running still saves when its start is untouched', async () => {
    const start = new Date(Date.now() - 30 * 60_000).toISOString();
    await openEdit({ datetime: start });
    set(field('location'), 'The other gate');
    expect((await save()).datetime).toBe(start);
  });

  it('a date that is no date is refused, and the form stays usable', async () => {
    await openEdit();
    set(field('date'), '12026-01-01');
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(screen.getByRole('button', { name: /save|update/i })).toBeEnabled());
    expect(svc.updateEvent).not.toHaveBeenCalled();
  });
  it('changing only the timezone keeps the clock time and moves the start', async () => {
    await openEdit();
    set(zone(), 'America/New_York');
    expect(field('time').value).toBe('15:00');
    expect(await save()).toMatchObject({ datetime: '2099-01-10T20:00:00.000Z', timezone: 'America/New_York' });
  });

  it('a changed time is read in the event timezone', async () => {
    await openEdit();
    set(field('time'), '18:30');
    expect((await save()).datetime).toBe('2099-01-10T17:30:00.000Z');
  });
});

describe('a timezone missing from the list', () => {
  it('is shown and selected, not replaced by the first option', async () => {
    await openEdit({ timezone: 'Europe/Berlin' });
    expect(zone().value).toBe('Europe/Berlin');
    expect(zone().selectedOptions[0]?.textContent).toBe('(UTC+01:00) Berlin');
  });
  it('stays in the list after another one is picked, so the host can go back to it', async () => {
    await openEdit({ timezone: 'Europe/Berlin' });
    set(zone(), 'Asia/Tokyo');
    set(zone(), 'Europe/Berlin');
    expect(zone().value).toBe('Europe/Berlin');
  });
  it('a name the browser does not know opens the form as UTC, never the browser clock, and another can be picked', async () => {
    await openEdit({ timezone: 'Etc/Unknown' });
    expect(field('time').value).toBe('14:00');
    set(zone(), 'Europe/Paris');
    expect((await save()).datetime).toBe('2099-01-10T13:00:00.000Z');
  });
  it('a listed one appears once', async () => {
    await openEdit();
    expect([...zone().options].filter((o) => o.value === 'Europe/Paris')).toHaveLength(1);
  });
  it('labels half-hour, western and southern zones', () => {
    expect(timezoneLabel('Asia/Kathmandu')).toBe('(UTC+05:45) Kathmandu');
    expect(timezoneLabel('America/St_Johns')).toBe('(UTC-03:30) St Johns');
    expect(timezoneLabel('Australia/Melbourne')).toBe('(UTC+10:00) Melbourne');
  });
});

describe('clock and moment', () => {
  const ZONES = ['Europe/Paris', 'America/New_York', 'Asia/Kolkata', 'Australia/Sydney', 'Pacific/Midway', 'Pacific/Auckland', 'America/St_Johns', 'UTC'];
  const DAY = 24 * 3_600_000;
  it.each(ZONES)('%s: a year of moments goes to a clock reading and back', (timezone) => {
    // Every half hour of a day on which the clocks change, two readings on any other. An hour that happens twice may
    // come back as its twin; nothing else may move.
    const wrong: string[] = [];
    let changes = 0;
    for (let day = Date.UTC(2027, 0, 1); day < Date.UTC(2028, 0, 1); day += DAY) {
      const changing = clockIn(day, timezone).time !== clockIn(day + DAY, timezone).time;
      if (changing) changes++;
      for (let at = day; at < day + DAY; at += changing ? DAY / 48 : DAY / 2) {
        const clock = clockIn(at, timezone);
        const back = momentAt(clock.date, clock.time, timezone);
        const again = clockIn(back, timezone);
        if (again.date !== clock.date || again.time !== clock.time || Math.abs(back.getTime() - at) > (changing ? 3_600_000 : 0)) wrong.push(new Date(at).toISOString());
      }
    }
    expect(wrong).toEqual([]);
    expect(changes).toBe(['Asia/Kolkata', 'Pacific/Midway', 'UTC'].includes(timezone) ? 0 : 2);
  });
  it('a time daylight saving skips moves forward by the hour', () => {
    expect(clockIn(momentAt('2027-03-28', '02:30', 'Europe/Paris'), 'Europe/Paris')).toEqual({ date: '2027-03-28', time: '03:30' });
    expect(clockIn(momentAt('2027-03-14', '02:30', 'America/New_York'), 'America/New_York')).toEqual({ date: '2027-03-14', time: '03:30' });
  });
  it('a half-hour change moves a skipped time forward by half an hour', () => {
    expect(momentAt('2027-10-03', '02:15', 'Australia/Lord_Howe').toISOString()).toBe('2027-10-02T15:45:00.000Z');
  });
  it.each([
    ['Europe/Paris', '2027-10-31', '02:30', '2027-10-31T00:30:00.000Z'],
    ['America/New_York', '2027-11-07', '01:30', '2027-11-07T05:30:00.000Z'],
    ['Australia/Sydney', '2027-04-04', '02:30', '2027-04-03T15:30:00.000Z'],
    ['Pacific/Auckland', '2027-04-04', '02:30', '2027-04-03T13:30:00.000Z'],
  ])('a time that happens twice is the first of the two, east and west: %s', (timezone, date, time, moment) => {
    expect(momentAt(date, time, timezone).toISOString()).toBe(moment);
  });
  it('an empty date is an invalid moment, not a crash', () => {
    expect(Number.isNaN(momentAt('', '', 'Europe/Paris').getTime())).toBe(true);
  });
});
