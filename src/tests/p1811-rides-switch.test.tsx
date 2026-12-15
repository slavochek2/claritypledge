// @vitest-environment jsdom
/**
 * P1811: there is NO rides switch. Edit event offers none for any hike preset or event, saving writes no rides key, and rides are
 * on by themselves for a hike whose preset asks how people are coming (when_transport, all), off for every other preset and event.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const svc = vi.hoisted(() => ({ getEventBySlug: vi.fn(), getEventGroupChatUrl: vi.fn(), updateEvent: vi.fn() }));
vi.mock('@/app/data/events-service', () => ({ eventsService: svc }));

import { EditEvent } from '@/app/prototypes/events/components/EditEvent';
import { SILENT_KEYS } from '@/app/data/event-update-changes';
import { eventUpdateColumns } from '@/app/data/event-write-columns';
import { ridesOn } from '@/app/prototypes/events/rides/ride-offer';

const base = {
  id: 'ev-1', slug: 'walk', title: 'Doi Suthep walk', description: 'A long enough description for the form to accept it.',
  datetime: '2099-01-01T11:00:00Z', timezone: 'Asia/Bangkok', durationMinutes: 60, location: 'Somewhere',
  hostId: 'host-1', hasGroupChat: false, preparationEnabled: false, statementTag: null,
  hikeRegistration: 'all',
};
const hike = { ...base, seriesSlug: 'social-hike', flow: 'social-hike' };
const night = { ...base, slug: 'night', seriesSlug: 'clarity-night', flow: 'clarity-night' };

function mount(slug: string) {
  render(
    <MemoryRouter initialEntries={[`/events/${slug}/edit`]}>
      <Routes><Route path="/events/:slug/edit" element={<EditEvent />} /></Routes>
    </MemoryRouter>,
  );
}
const lastUpdate = (): Record<string, unknown> => (svc.updateEvent.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
const save = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(svc.updateEvent).toHaveBeenCalledTimes(1));
};

beforeEach(() => {
  auth.value = { user: { id: 'host-1' }, session: { user: { id: 'host-1' } }, isLoading: false, sessionChecked: true };
  svc.getEventGroupChatUrl.mockResolvedValue(null);
  svc.updateEvent.mockResolvedValue(true);
  svc.updateEvent.mockClear();
});
afterEach(cleanup);

describe('P1811: no rides switch', () => {
  it.each(['all', 'when_transport', 'when', 'optional'])('a hike on %s offers no switch and saves no rides key', async (hikeRegistration) => {
    svc.getEventBySlug.mockResolvedValue({ ...hike, hikeRegistration });
    mount('walk');
    await screen.findByTestId('hike-questions-settings');
    expect(screen.queryByTestId('rides-in-chat-switch')).toBeNull();
    expect(screen.queryByText(/Arrange rides/i)).toBeNull();
    await save();
    expect(Object.keys(lastUpdate()).some((k) => /rides/i.test(k))).toBe(false);
  });

  it('a non-hike offers none either', async () => {
    svc.getEventBySlug.mockResolvedValue(night);
    mount('night');
    await screen.findByDisplayValue('Doi Suthep walk');
    expect(screen.queryByTestId('rides-in-chat-switch')).toBeNull();
  });

  it('is automatic: on for a transport-asking hike, off for another preset or event; no rides column is written', () => {
    expect(ridesOn(hike)).toBe(true);
    expect(ridesOn({ ...hike, hikeRegistration: 'when_transport' })).toBe(true);
    expect(ridesOn({ ...hike, hikeRegistration: 'when' })).toBe(false);
    expect(ridesOn({ ...hike, hikeRegistration: 'optional' })).toBe(false);
    expect(ridesOn(night)).toBe(false);
    expect(Object.keys(eventUpdateColumns({ hikeRegistration: 'all', title: 'x' } as never)).some((k) => /rides/i.test(k))).toBe(false);
    expect(SILENT_KEYS.some((k) => /rides/i.test(k))).toBe(false);
  });
});
