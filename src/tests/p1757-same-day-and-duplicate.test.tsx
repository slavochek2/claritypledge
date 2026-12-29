// @vitest-environment jsdom
/**
 * P1757: same-day events (Create + Edit), ended events refuse Edit, Duplicate prefill, host banner.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const svc = vi.hoisted(() => ({
  getEventBySlug: vi.fn(),
  getEventGroupChatUrl: vi.fn(),
  updateEvent: vi.fn(),
  createEvent: vi.fn(),
}));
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

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const minutesFromNow = (m: number) => new Date(Date.now() + m * 60 * 1000);

const LONG = 'A long enough description for the form to accept it.';

function setValue(id: string, value: string) {
  fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value } });
}

function mountCreate(url = '/events/new') {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/events/new" element={<CreateEvent />} /></Routes>
    </MemoryRouter>,
  );
}

function mountEdit() {
  render(
    <MemoryRouter initialEntries={['/events/walk/edit']}>
      <Routes><Route path="/events/:slug/edit" element={<EditEvent />} /></Routes>
    </MemoryRouter>,
  );
}

const source = (over: Record<string, unknown> = {}) => ({
  id: 'ev-1', slug: 'walk', title: 'Doi Suthep walk', description: LONG + ' Source.',
  datetime: '2099-01-01T11:00:00Z', timezone: 'Asia/Bangkok', durationMinutes: 180, location: 'Somewhere nice',
  meetingMode: 'in_person', maxAttendees: 12, hostId: 'host-1', hasGroupChat: false,
  preparationEnabled: true, statementTag: null, ...over,
});

beforeEach(() => {
  // Noon today: just after midnight "10 minutes ago" is yesterday, and the date field's own minimum refuses it before the form does.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date().setHours(12, 0, 0, 0) });
  auth.value = { user: { id: 'host-1' }, session: { user: { id: 'host-1' } }, isLoading: false, sessionChecked: true };
  svc.getEventGroupChatUrl.mockResolvedValue(null);
  svc.updateEvent.mockReset().mockResolvedValue(true);
  svc.createEvent.mockReset().mockResolvedValue({ slug: 'new-one' });
  svc.getEventBySlug.mockReset();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function fillAndSubmitCreate(start: Date) {
  setValue('title', 'Evening walk talk');
  setValue('description', LONG);
  setValue('location', 'Park');
  setValue('date', localDate(start));
  setValue('time', localTime(start));
  fireEvent.click(screen.getByRole('button', { name: 'Publish Event' }));
}

describe('P1757 Create: same-day', () => {
  it("date min is today's local date", async () => {
    mountCreate();
    expect((document.getElementById('date') as HTMLInputElement).min).toBe(localDate(new Date()));
  });

  it('accepts a start 3 minutes ago', async () => {
    mountCreate();
    await fillAndSubmitCreate(minutesFromNow(-3));
    await waitFor(() => expect(svc.createEvent).toHaveBeenCalledTimes(1));
  });

  it('rejects a start 10 minutes ago with the message', async () => {
    mountCreate();
    await fillAndSubmitCreate(minutesFromNow(-10));
    expect(await screen.findByText('Event must be now or in the future')).toBeInTheDocument();
    expect(svc.createEvent).not.toHaveBeenCalled();
  });

  it('an empty time asks for a time instead of crashing', async () => {
    mountCreate();
    setValue('title', 'Evening walk talk');
    setValue('description', LONG);
    setValue('location', 'Park');
    setValue('date', localDate(minutesFromNow(60 * 24)));
    setValue('time', '');
    fireEvent.click(screen.getByRole('button', { name: 'Publish Event' }));
    expect(await screen.findByText('Please select a time')).toBeInTheDocument();
  });
});

describe('P1757 Edit', () => {
  // An in-progress event: started 30 minutes ago, 120 minutes long.
  const inProgress = () => source({ datetime: minutesFromNow(-30).toISOString(), durationMinutes: 120 });

  it('an unchanged start on an in-progress event saves', async () => {
    svc.getEventBySlug.mockResolvedValue(inProgress());
    mountEdit();
    await screen.findByRole('button', { name: 'Save Changes' });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(svc.updateEvent).toHaveBeenCalledTimes(1));
  });

  it("an in-progress event that started yesterday keeps its own date valid for the browser's min", async () => {
    // Started 1500 minutes ago (yesterday), 1600 minutes long: still running.
    const start = minutesFromNow(-1500);
    svc.getEventBySlug.mockResolvedValue(source({ datetime: start.toISOString(), durationMinutes: 1600 }));
    mountEdit();
    await screen.findByRole('button', { name: 'Save Changes' });
    const input = document.getElementById('date') as HTMLInputElement;
    expect(input.value).toBe(localDate(start));
    expect(input.getAttribute('min')).toBe(localDate(start));
  });

  it('moving the start into the past is rejected', async () => {
    svc.getEventBySlug.mockResolvedValue(source({ datetime: minutesFromNow(600).toISOString(), durationMinutes: 120 }));
    mountEdit();
    await screen.findByRole('button', { name: 'Save Changes' });
    const past = minutesFromNow(-10);
    setValue('date', localDate(past));
    setValue('time', localTime(past));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Event must start in the future')).toBeInTheDocument();
    expect(svc.updateEvent).not.toHaveBeenCalled();
  });

  it('an ended event shows the ended message and offers Duplicate, not the form', async () => {
    svc.getEventBySlug.mockResolvedValue(source({ datetime: minutesFromNow(-600).toISOString(), durationMinutes: 60 }));
    mountEdit();
    expect(await screen.findByText("This event has ended and can't be edited.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Changes' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Duplicate as new event' });
    expect(link.getAttribute('href')).toBe('/events/new?from=walk');
  });
});

describe('P1757 Duplicate prefill', () => {
  it('prefills from a hosted source, leaves date empty, keeps preparation', async () => {
    svc.getEventBySlug.mockResolvedValue(source());
    mountCreate('/events/new?from=walk');
    await waitFor(() => expect((document.getElementById('title') as HTMLInputElement).value).toBe('Doi Suthep walk'));
    expect((document.getElementById('description') as HTMLTextAreaElement).value).toBe(LONG + ' Source.');
    expect((document.getElementById('location') as HTMLInputElement).value).toBe('Somewhere nice');
    expect((document.getElementById('maxAttendees') as HTMLInputElement).value).toBe('12');
    expect((document.getElementById('date') as HTMLInputElement).value).toBe('');
    expect(document.querySelectorAll('select')[1]).toHaveProperty('value', '180');
    // Remaining Create fields: timezone, time of day (local), meeting mode.
    expect(document.querySelectorAll('select')[0]).toHaveProperty('value', 'Asia/Bangkok');
    expect((document.getElementById('time') as HTMLInputElement).value).toBe(
      new Date('2099-01-01T11:00:00Z').toTimeString().slice(0, 5),
    );
    expect(screen.getByTestId('meeting-mode-in_person')).toBeChecked();
    expect(screen.getByTestId('prep-enabled').getAttribute('data-state')).toBe('checked');
    expect(svc.createEvent).not.toHaveBeenCalled();
  });

  it('ignores `from` when the caller is not the host', async () => {
    svc.getEventBySlug.mockResolvedValue(source({ hostId: 'someone-else' }));
    mountCreate('/events/new?from=walk');
    await waitFor(() => expect(svc.getEventBySlug).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect((document.getElementById('title') as HTMLInputElement).value).toBe('');
  });
});

describe('P1757 EventDetail host banner (source text)', () => {
  const DETAIL = readFileSync(join(process.cwd(), 'src/app/prototypes/events/components/EventDetail.tsx'), 'utf-8');
  it('has an ended-event Duplicate block and Duplicate on the upcoming banner', () => {
    const idx = DETAIL.indexOf('{isHost && hasEnded && (');
    expect(idx).toBeGreaterThan(-1);
    const block = DETAIL.slice(idx, idx + 900);
    expect(block).toContain('You hosted this event');
    expect(block).toContain('Duplicate');
    expect(block).toContain('/events/new?from=');
    expect(block).not.toContain('Edit');
    expect((DETAIL.match(/\/events\/new\?from=/g) ?? []).length).toBe(2);
    expect(DETAIL).toContain('flex flex-wrap items-center justify-between gap-2');
  });
});
