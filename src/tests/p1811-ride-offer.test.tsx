/**
 * @file p1811-ride-offer.test.tsx
 * @description P1811: which offer a person's answers call for and the text it writes; nothing is sent without the press; the
 * offer ends when posted, dismissed or started; and every WhatsApp line says "hike chat" only on a hike with the switch on.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { EventWithHost } from '@/app/types';

const service = vi.hoisted(() => ({ getMyRideAnswers: vi.fn(), postRideOffer: vi.fn(), dismissRideOffer: vi.fn() }));
vi.mock('@/app/data/ride-offer-service', () => service);
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }));
const tick = vi.hoisted(() => ({ value: 0 }));
vi.mock('@/app/contexts/offline-status-context', async (orig) => ({
  ...(await orig<object>()),
  useConnectivity: () => ({ offline: false, reconnectTick: tick.value }),
}));
const opened = vi.hoisted(() => ({ value: false as boolean | undefined }));
vi.mock('@/app/prototypes/events/use-group-chat-opened', async (orig) => ({
  ...(await orig<object>()),
  useGroupChatOpened: () => ({ opened: opened.value, markOpened: vi.fn() }),
}));

import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { composeRidePost, rideOfferKind, ridesInChat } from '@/app/prototypes/events/rides/ride-offer';
import { RideOffer } from '@/app/prototypes/events/rides/RideOffer';
import { EventPageGroupChat } from '@/app/prototypes/events/components/EventPageGroupChat';
import { EventBox, RegisteredBlock } from '@/app/prototypes/events/prep/PrepPieces';
import { HikeRegistrationQuestions } from '@/app/prototypes/events/components/HikeRegistrationQuestions';
import { offersPreparation } from '@/app/prototypes/events/series-recipes';

const WHATSAPP = 'https://chat.whatsapp.com/abc';
const HOUR = 3_600_000;
const LATER = new Date(Date.now() + 72 * HOUR).toISOString();
const hike = (over: Partial<EventWithHost> = {}): EventWithHost => ({
  id: 'ev-1', slug: 'test-hike', title: 'Test hike', description: '', flow: 'social-hike', hikeRegistration: 'all', ridesInChat: true,
  datetime: new Date(Date.now() + 72 * HOUR).toISOString(), durationMinutes: 120, location: 'Cafe', hasGroupChat: true, status: 'upcoming',
  hostId: 'host-1', hostName: 'Host', attendeeCount: 1, ...over,
} as unknown as EventWithHost);

const car = { transport: 'car', freeSeats: 2, help: null, rideOffer: null };
function Where() { return <p data-testid="where">{useLocation().pathname}</p>; }
const refresh = vi.fn();
const show = (ui: React.ReactNode) => render(
  <ChatContext.Provider value={{ chats: [], refresh } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={['/events/test-hike']}>
      <Where />
      <Routes><Route path="*" element={ui} /></Routes>
    </MemoryRouter>
  </ChatContext.Provider>,
);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  opened.value = false;
  refresh.mockResolvedValue([{ kind: 'event', event: { id: 'ev-1' }, conversationId: 'conv-1' }]);
  service.getMyRideAnswers.mockResolvedValue(car);
  service.postRideOffer.mockResolvedValue('conv-1');
  service.dismissRideOffer.mockResolvedValue(undefined);
});

describe('which hikes and which offer', () => {
  it.each([
    [{}, true],
    [{ hikeRegistration: 'when_transport' }, true],
    [{ ridesInChat: false }, false],
    [{ ridesInChat: undefined }, false],
    [{ hikeRegistration: 'when' }, false],
    [{ hikeRegistration: 'optional' }, false],
    [{ flow: 'clarity-night' }, false],
  ] as const)('%o arranges rides in its chat: %s', (over, expected) => {
    expect(ridesInChat(hike(over as Partial<EventWithHost>))).toBe(expected);
  });

  it.each([
    ['car', 1, null, 'car'], ['car', 0, null, null], ['motorbike', 1, null, 'motorbike'], ['motorbike', 0, null, null],
    ['need_ride', null, 'sweep', 'need_ride'], ['need_ride', null, 'transport_lead', 'transport_lead'],
    ['bike_or_foot', null, null, null], [null, null, null, null],
  ] as const)('%s, %s seats, help %s: %s', (transport, freeSeats, help, kind) => {
    expect(rideOfferKind({ transport: transport as never, freeSeats, help: help as never })).toBe(kind);
  });

  it('writes the post and drops the words of every empty field', () => {
    expect(composeRidePost('car', 2, 'Nimman', '7:00')).toBe("I'm driving and have 2 free seats. Leaving from Nimman at 7:00.");
    expect(composeRidePost('car', 1, ' Nimman ', '')).toBe("I'm driving and have 1 free seat. Leaving from Nimman.");
    expect(composeRidePost('car', 2, '', '7:00')).toBe("I'm driving and have 2 free seats. Leaving at 7:00.");
    expect(composeRidePost('car', 2, ' ', ' ')).toBe("I'm driving and have 2 free seats.");
    expect(composeRidePost('motorbike', 1, '', '')).toBe("I'm going by motorbike and can take 1 passenger.");
    expect(composeRidePost('motorbike', 2, 'Nimman', '')).toBe("I'm going by motorbike and can take 2 passengers. Leaving from Nimman.");
    expect(composeRidePost('need_ride', 0, 'Nimman', '')).toBe('I need a ride. Coming from Nimman.');
    expect(composeRidePost('need_ride', 0, '', '')).toBe('I need a ride.');
    expect(composeRidePost('transport_lead', 0, 'Nimman', '')).toBe("I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here. Coming from Nimman.");
  });
});

describe('the offer', () => {
  it('sends only on the press, the text as shown, then opens the chat', async () => {
    show(<RideOffer event={hike()} viewerId="u-1" />);
    fireEvent.change(await screen.findByTestId('ride-offer-place'), { target: { value: 'Nimman' } });
    fireEvent.change(screen.getByTestId('ride-offer-time'), { target: { value: '7:00' } });
    expect(service.postRideOffer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/conv-1'));
    expect(service.postRideOffer).toHaveBeenCalledTimes(1);
    expect(service.postRideOffer).toHaveBeenCalledWith('ev-1', 'u-1', "I'm driving and have 2 free seats. Leaving from Nimman at 7:00.");
  });

  it("the person's own text is what is sent, and the fields step aside", async () => {
    show(<RideOffer event={hike()} viewerId="u-1" />);
    fireEvent.change(await screen.findByTestId('ride-offer-text'), { target: { value: 'Two seats from the old city' } });
    expect(screen.queryByTestId('ride-offer-place')).toBeNull();
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    await waitFor(() => expect(service.postRideOffer).toHaveBeenCalledWith('ev-1', 'u-1', 'Two seats from the old city'));
  });

  it('an empty text is not sent; a failed post keeps the text and can be tried again', async () => {
    show(<RideOffer event={hike()} viewerId="u-1" />);
    const text = await screen.findByTestId('ride-offer-text');
    fireEvent.change(text, { target: { value: '  ' } });
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    expect(service.postRideOffer).not.toHaveBeenCalled();
    expect(screen.getByTestId('ride-offer-error')).toBeInTheDocument();
    service.postRideOffer.mockRejectedValueOnce(new Error('offline'));
    fireEvent.change(text, { target: { value: 'My text' } });
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    await waitFor(() => expect(screen.getByTestId('ride-offer-error')).toHaveTextContent('Could not post'));
    expect(text).toHaveValue('My text');
    expect(screen.getByTestId('where')).toHaveTextContent('/events/test-hike');
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/conv-1'));
  });

  it('"Not now" is saved and takes the offer away; a failed save keeps it', async () => {
    service.dismissRideOffer.mockRejectedValueOnce(new Error('offline'));
    show(<RideOffer event={hike()} viewerId="u-1" />);
    fireEvent.click(await screen.findByTestId('ride-offer-not-now'));
    expect(await screen.findByTestId('ride-offer-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ride-offer-not-now'));
    await waitFor(() => expect(screen.queryByTestId('ride-offer')).toBeNull());
    expect(service.postRideOffer).not.toHaveBeenCalled();
  });

  it('Post on an emptied text sends nothing, says so and gives the fields back; leaving the box alone changes nothing', async () => {
    show(<RideOffer event={hike()} viewerId="u-1" />);
    const text = await screen.findByTestId('ride-offer-text');
    fireEvent.change(text, { target: { value: '  ' } });
    fireEvent.blur(text);
    expect(text).toHaveValue('  ');
    fireEvent.click(screen.getByTestId('ride-offer-post'));
    expect(service.postRideOffer).not.toHaveBeenCalled();
    expect(screen.getByTestId('ride-offer-error')).toHaveTextContent('nothing was posted');
    expect(screen.getByTestId('ride-offer-place')).toBeInTheDocument();
    expect(text).toHaveValue("I'm driving and have 2 free seats.");
  });

  it('a slow post does not pull the person back from another page', async () => {
    let done: (id: string) => void = () => {};
    service.postRideOffer.mockReturnValue(new Promise<string>((r) => { done = r; }));
    show(<><Link to="/elsewhere">away</Link><RideOffer event={hike()} viewerId="u-1" /></>);
    fireEvent.click(await screen.findByTestId('ride-offer-post'));
    // What is being sent cannot be changed underneath the send.
    expect(screen.getByTestId('ride-offer-text')).toHaveAttribute('readonly');
    fireEvent.click(screen.getByText('away'));
    await act(async () => { done('conv-1'); });
    expect(screen.getByTestId('where')).toHaveTextContent('/elsewhere');
  });

  it('pressed after the start on a page left open: the offer ends and nothing is sent', async () => {
    show(<RideOffer event={hike()} viewerId="u-1" />);
    const post = await screen.findByTestId('ride-offer-post');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 100 * HOUR);
    fireEvent.click(post);
    now.mockRestore();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
    expect(service.postRideOffer).not.toHaveBeenCalled();
  });

  it('a hidden tab reads nothing until it is looked at', async () => {
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    show(<RideOffer event={hike()} viewerId="u-1" />);
    await act(async () => {});
    expect(service.getMyRideAnswers).not.toHaveBeenCalled();
    seen.mockRestore();
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByTestId('ride-offer')).toBeInTheDocument();
    expect(service.getMyRideAnswers).toHaveBeenCalledTimes(1);
  });

  it('answers that could not be read are read again when the connection comes back', async () => {
    service.getMyRideAnswers.mockRejectedValueOnce(new Error('offline'));
    const ui = () => <MemoryRouter><RideOffer event={hike({ datetime: LATER })} viewerId="u-1" /></MemoryRouter>;
    const { rerender } = render(ui());
    await waitFor(() => expect(service.getMyRideAnswers).toHaveBeenCalledTimes(1));
    await act(async () => {});
    tick.value += 1;
    rerender(ui());
    expect(await screen.findByTestId('ride-offer')).toBeInTheDocument();
  });

  it('a rider is asked where from, not when', async () => {
    service.getMyRideAnswers.mockResolvedValue({ transport: 'need_ride', freeSeats: null, help: null, rideOffer: null });
    show(<RideOffer event={hike()} viewerId="u-1" />);
    expect(await screen.findByTestId('ride-offer-text')).toHaveValue('I need a ride.');
    expect(screen.queryByTestId('ride-offer-time')).toBeNull();
  });

  it.each([
    ['already posted', {}, { ...car, rideOffer: 'posted' }],
    ['dismissed', {}, { ...car, rideOffer: 'dismissed' }],
    ['no seats', {}, { ...car, freeSeats: 0 }],
    ['not registered', {}, null],
  ] as const)('no offer: %s', async (_name, over, answers) => {
    service.getMyRideAnswers.mockResolvedValue(answers);
    show(<RideOffer event={hike(over)} viewerId="u-1" />);
    await waitFor(() => expect(service.getMyRideAnswers).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
  });

  it.each([
    ['switch off', { ridesInChat: false }],
    ['started', { datetime: new Date(Date.now() - HOUR).toISOString() }],
    ['cancelled', { status: 'cancelled' }],
  ] as const)('no offer and no read of the answers: %s', async (_name, over) => {
    show(<RideOffer event={hike(over as Partial<EventWithHost>)} viewerId="u-1" />);
    await Promise.resolve();
    expect(service.getMyRideAnswers).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ride-offer')).toBeNull();
  });
});

const NEW_LINE = 'Announcements, photos, and last-minute messages on the day. Rides: in the hike chat.';
const OLD_LINE = 'Last-minute changes, questions, lifts.';
const FORM = { open: true, datetime: new Date(Date.now() + 72 * HOUR).toISOString(), minutes: 15, busy: false, onCancel: () => {}, onSubmit: () => {} };

describe.each([[true], [false]])('the WhatsApp lines, switch %s', (on) => {
  const event = hike({ ridesInChat: on });
  const page = (over: Partial<Parameters<typeof EventPageGroupChat>[0]> = {}) =>
    <EventPageGroupChat event={event} groupChatUrl={WHATSAPP} viewerId="u-1" member hasEnded={false} {...over} />;

  it('event page, registered', () => {
    const { container } = show(page());
    expect(container.textContent?.includes(NEW_LINE)).toBe(on);
    expect(container.textContent?.includes(OLD_LINE)).toBe(!on);
  });
  it('event page, group opened before, and no group at all: the way to the chat stays', () => {
    opened.value = true;
    const first = show(page());
    expect(first.queryByTestId('open-hike-chat') !== null).toBe(on);
    first.unmount();
    const none = show(page({ groupChatUrl: null }));
    expect(none.container.textContent?.includes('Rides: in the hike chat.')).toBe(on);
    expect(none.container.textContent).not.toContain('Announcements');
  });
  it('event page, not registered: the locked line, and no way into a chat they cannot read', () => {
    const { container } = show(page({ member: false, groupChatUrl: null }));
    expect(container.textContent?.includes('Rides are arranged in the hike chat.')).toBe(on);
    expect(container.textContent?.includes('If you need a lift, just ask.')).toBe(!on);
    expect(screen.queryByTestId('open-hike-chat')).toBeNull();
  });
  it('confirm page and the end of the preparation', () => {
    const confirm = show(<RegisteredBlock event={event} groupChatUrl={WHATSAPP} viewerId="u-1" />);
    expect(confirm.container.textContent?.includes(NEW_LINE)).toBe(on);
    expect(confirm.container.textContent?.includes(OLD_LINE)).toBe(!on);
    confirm.unmount();
    // Opened before: the link is gone, so the line no longer describes the group.
    opened.value = true;
    const again = show(<RegisteredBlock event={event} groupChatUrl={WHATSAPP} viewerId="u-1" />);
    expect(again.container.textContent?.includes('Rides: in the hike chat.')).toBe(on);
    expect(again.container.textContent).not.toContain('Announcements');
    again.unmount();
    opened.value = false;
    const end = show(<EventBox event={event} groupChatUrl={WHATSAPP} title={null} testId="end-card" plainChatLine viewerId="u-1" />);
    expect(end.container.textContent?.includes(NEW_LINE)).toBe(on);
    expect(end.container.textContent?.includes(OLD_LINE)).toBe(!on);
  });
  it('the registration form: driver, rider and transport lead', () => {
    show(<HikeRegistrationQuestions {...FORM} ridesInChat={ridesInChat(event)} />);
    const said = () => document.body.textContent ?? '';
    fireEvent.click(screen.getByTestId('hike-transport-car'));
    fireEvent.change(screen.getByTestId('hike-free-seats'), { target: { value: '2' } });
    expect(said().includes('Post your free seats in the hike chat')).toBe(on);
    expect(said().includes("in the hike's WhatsApp group")).toBe(!on);
    fireEvent.click(screen.getByTestId('hike-transport-need_ride'));
    expect(said().includes('Rides are arranged in the hike chat.')).toBe(on);
    expect(said().includes("you'll get the hike's WhatsApp group")).toBe(!on);
    fireEvent.click(screen.getByTestId('hike-volunteer-yes'));
    fireEvent.click(screen.getByTestId('hike-help-transport_lead'));
    expect(screen.getByTestId('hike-role-instructions').textContent?.includes('driver numbers')).toBe(!on);
    expect(screen.getByTestId('hike-role-instructions').textContent?.includes('WhatsApp')).toBe(!on);
  });
});

describe('the way into the chat', () => {
  it('"hike chat" opens the event chat, read afresh when the list does not have it yet', async () => {
    show(<EventPageGroupChat event={hike()} groupChatUrl={WHATSAPP} viewerId="u-1" member hasEnded={false} />);
    fireEvent.click(screen.getByTestId('open-hike-chat'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/conv-1'));
  });
  it('a list read overtaken by a newer one is read once more, not shown as an error', async () => {
    refresh.mockResolvedValueOnce(null).mockResolvedValueOnce([{ kind: 'event', event: { id: 'ev-1' }, conversationId: 'conv-9' }]);
    show(<EventPageGroupChat event={hike()} groupChatUrl={WHATSAPP} viewerId="u-1" member hasEnded={false} />);
    fireEvent.click(screen.getByTestId('open-hike-chat'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/conv-9'));
    expect(toastError).not.toHaveBeenCalled();
  });

  it('stays on the page when the chat list cannot be read', async () => {
    refresh.mockResolvedValue(null);
    show(<EventPageGroupChat event={hike()} groupChatUrl={WHATSAPP} viewerId="u-1" member hasEnded={false} />);
    fireEvent.click(screen.getByTestId('open-hike-chat'));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Could not open the hike chat. Please try again.'));
    expect(screen.getByTestId('where')).toHaveTextContent('/events/test-hike');
  });
  it('every hike confirms on the preparation confirm page, so the other confirm screen needs no ride words', () => {
    expect(offersPreparation(hike({ preparationEnabled: false }))).toBe(true);
  });
});
