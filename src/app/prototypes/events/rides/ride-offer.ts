/**
 * @file ride-offer.ts
 * @description P1811: the rules and words of a hike whose rides are arranged in the event chat. Pure: which events do it, which
 * offer a person's answers call for, and the text it starts them with. The server applies the same rules in
 * post_ride_offer (supabase/migrations/20261214161046_p1811_rides_in_the_hike_chat.sql).
 */
import { hikeAsksOf, type HikeHelp, type HikeTransport } from '@/app/data/hike-answer-model';
import { recipeForEvent } from '../series-recipes';

type RideEvent = { flow?: string | null; seriesSlug?: string | null; hikeRegistration?: string | null } | null | undefined;

/** The one client rule, with no host switch: the event is a hike and its form asks how people are coming. */
export const ridesOn = (e: RideEvent): boolean =>
  !!e && recipeForEvent(e).registration === 'hike' && hikeAsksOf(e).transport;

export type RideOfferKind = 'car' | 'motorbike' | 'need_ride' | 'transport_lead';

/** The offer these answers call for, or null (on foot, by bicycle, no free seats, transport not asked). */
export function rideOfferKind(a: { transport: HikeTransport | null; freeSeats: number | null; help: HikeHelp | null }): RideOfferKind | null {
  if (a.transport === 'need_ride') return a.help === 'transport_lead' ? 'transport_lead' : 'need_ride';
  if (a.transport === 'car' || a.transport === 'motorbike') return (a.freeSeats ?? 0) >= 1 ? a.transport : null;
  return null;
}

/** A driver says where and when they leave in one free text; a person who needs a ride says where they can be picked up. */
export const isDriver = (kind: RideOfferKind): boolean => kind === 'car' || kind === 'motorbike';

/** Founder decision: the card's words. Drivers offer seats; everyone else finds a ride. */
export const RIDE_OFFER_TITLE: Record<RideOfferKind, string> = {
  car: 'Offer your free seats',
  motorbike: 'Offer your free seats',
  need_ride: 'Find a ride',
  transport_lead: 'Find a ride',
};
/** The question above the text box; it stays in view while the person writes. */
export const RIDE_QUESTION: Record<RideOfferKind, string> = {
  car: 'Where do you leave from, and when?',
  motorbike: 'Where do you leave from, and when?',
  need_ride: 'Where can you be picked up, and when?',
  transport_lead: 'Where can you be picked up, and when?',
};
/** P1855 (founder, 2026-12-16): the button says what it does, for drivers and riders alike. */
export const RIDE_POST_CTA = 'Post in event chat';

const seatsLine = (kind: RideOfferKind, seats: number): string => {
  if (kind === 'car') return `I'm driving and have ${seats} free seat${seats === 1 ? '' : 's'}.`;
  if (kind === 'motorbike') return `I'm going by motorbike and can take ${seats} passenger${seats === 1 ? '' : 's'}.`;
  return kind === 'transport_lead' ? "I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here." : 'I need a ride.';
};

/** What the text box starts with: the one fact the form already knows. The person changes it or adds to it as they like, and
 *  exactly what is in the box is posted (P1855, founder, 2026-12-16: never put words in their mouth). */
export const rideDraft = (kind: RideOfferKind, seats: number): string => `${seatsLine(kind, seats)} `;

export const RIDE_NOT_NOW = 'Not now';
export const RIDE_POST_FAILED = 'Could not post. Your text is still here, please try again.';
export const RIDE_TEXT_EMPTY = 'Write where and when first.';
export const RIDE_DISMISS_FAILED = 'Could not save. Please try again.';

/** The line under the WhatsApp link on an event with rides. "event chat" is the link to it. */
export const RIDES_GROUP_LINE = {
  before: 'Last-minute news on the day. Rides: in the ',
  /** No WhatsApp link on screen: only the half that is still true. */
  beforeAlone: 'Rides: in the ',
  link: 'event chat',
  after: '.',
} as const;
export const RIDES_CHAT_FAILED = 'Could not open the event chat. Please try again.';
/** Before registering: the founder's locked line, with its second half replaced by the line above. */
export const RIDES_LOCKED_LINE =
  "Register and you'll get an invitation to our private WhatsApp group, right here. Announcements, photos, and last-minute messages on the day. Rides are arranged in the event chat.";

/** P1855: on the confirmation, where a posted ride card was. "event chat" is the link to it. */
export const RIDE_POSTED = { before: 'Posted in the ', link: 'event chat' } as const;

/** P1855 (founder, 2026-12-16): the registration form's lines, for the person who needs a ride and for a driver with free seats. */
export const RIDE_FORM_NEED_LINE = 'After you register, you can post in the event chat that you need a ride.';
export const RIDE_FORM_SEATS_LINE = 'After you register, you can post your free seats in the event chat.';

/** The action block's words (every event has an event chat). */
export const EVENT_CHAT_LABEL = 'Event chat';
