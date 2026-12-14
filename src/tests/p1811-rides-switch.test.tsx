// @vitest-environment jsdom
/**
 * P1811: the "Arrange rides in the hike chat" switch on Edit event. Offered for a hike whose preset asks how people are coming
 * (when_transport, all); never for 'when', 'optional' or a non-hike; saving a preset that does not ask writes false; the write
 * is a silent key, so it never sends the "event updated" email.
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
import { SILENT_KEYS, updateNeedsEmail } from '@/app/data/event-update-changes';
import { eventUpdateColumns } from '@/app/data/event-write-columns';
import { eventFlowFields } from '@/app/data/event-flow-row';
import { RIDES_SWITCH_HELP, RIDES_SWITCH_LABEL } from '@/app/prototypes/events/rides/ride-offer';

const base = {
  id: 'ev-1', slug: 'walk', title: 'Doi Suthep walk', description: 'A long enough description for the form to accept it.',
  datetime: '2099-01-01T11:00:00Z', timezone: 'Asia/Bangkok', durationMinutes: 60, location: 'Somewhere',
  hostId: 'host-1', hasGroupChat: false, preparationEnabled: false, statementTag: null,
  hikeRegistration: 'all', ridesInChat: false,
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

describe('P1811: rides-in-chat switch on Edit event', () => {
  it.each(['all', 'when_transport'])('a hike on %s offers the switch, off by default, with its words', async (hikeRegistration) => {
    svc.getEventBySlug.mockResolvedValue({ ...hike, hikeRegistration });
    mount('walk');
    const sw = (await screen.findByTestId('rides-in-chat-switch')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    expect(screen.getByText(RIDES_SWITCH_LABEL)).toBeInTheDocument();
    expect(screen.getByText(RIDES_SWITCH_HELP)).toBeInTheDocument();
    expect(sw.closest('label')?.className).toContain('min-h-10'); // 40px touch height
  });

  it.each(['when', 'optional'])('a hike on %s does not offer it', async (hikeRegistration) => {
    svc.getEventBySlug.mockResolvedValue({ ...hike, hikeRegistration });
    mount('walk');
    await screen.findByTestId('hike-questions-settings');
    expect(screen.queryByTestId('rides-in-chat-switch')).toBeNull();
  });

  it('a non-hike does not offer it and sends no ridesInChat key', async () => {
    svc.getEventBySlug.mockResolvedValue(night);
    mount('night');
    await screen.findByRole('button', { name: 'Save Changes' });
    expect(screen.queryByTestId('rides-in-chat-switch')).toBeNull();
    await save();
    expect(lastUpdate()).not.toHaveProperty('ridesInChat');
  });

  it('loads the stored value and saves a change', async () => {
    svc.getEventBySlug.mockResolvedValue({ ...hike, ridesInChat: true });
    mount('walk');
    const sw = (await screen.findByTestId('rides-in-chat-switch')) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    fireEvent.click(sw);
    await save();
    expect(lastUpdate().ridesInChat).toBe(false);
  });

  it('switching on and saving writes true', async () => {
    svc.getEventBySlug.mockResolvedValue(hike);
    mount('walk');
    fireEvent.click(await screen.findByTestId('rides-in-chat-switch'));
    await save();
    expect(lastUpdate().ridesInChat).toBe(true);
  });

  it('saving on a preset that does not ask transport writes false, even if the switch was on', async () => {
    svc.getEventBySlug.mockResolvedValue({ ...hike, ridesInChat: true });
    mount('walk');
    await screen.findByTestId('rides-in-chat-switch');
    fireEvent.click(screen.getByTestId('hike-registration-when'));
    expect(screen.queryByTestId('rides-in-chat-switch')).toBeNull();
    await save();
    expect(lastUpdate().ridesInChat).toBe(false);
  });
});

describe('P1811: the setting as data', () => {
  it('maps to rides_in_chat on write, reads back strictly, and is a silent key', () => {
    expect(eventUpdateColumns({ ridesInChat: true })).toEqual({ rides_in_chat: true });
    expect(eventUpdateColumns({ title: 'x' })).not.toHaveProperty('rides_in_chat');
    expect(eventFlowFields({ rides_in_chat: true }).ridesInChat).toBe(true);
    expect(eventFlowFields({ rides_in_chat: null }).ridesInChat).toBe(false);
    expect(eventFlowFields({}).ridesInChat).toBe(false);
    expect(SILENT_KEYS).toContain('rides_in_chat');
    expect(updateNeedsEmail({ rides_in_chat: true, hike_registration: 'all' }, null)).toBe(false);
    expect(updateNeedsEmail({ rides_in_chat: true, title: 'new' }, { title: 'old' })).toBe(true); // control: a loud key still emails
  });
});
