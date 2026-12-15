/**
 * @file ride-offer.ts
 * @description P1811: the rules and words of a hike whose rides are arranged in the event chat. Pure: which events do it, which
 * offer a person's answers call for, and the text the offer writes for them. The server applies the same rules in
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

/** Founder decision: the card's words. Drivers offer seats; everyone else finds a ride. The text is never prefilled. */
export const RIDE_OFFER_TITLE: Record<RideOfferKind, string> = {
  car: 'Offer your free seats',
  motorbike: 'Offer your free seats',
  need_ride: 'Find a ride',
  transport_lead: 'Find a ride',
};
export const RIDE_PLACEHOLDER: Record<RideOfferKind, string> = {
  car: 'Where do you leave from, and when?',
  motorbike: 'Where do you leave from, and when?',
  need_ride: 'Where can you be picked up, and when?',
  transport_lead: 'Where can you be picked up, and when?',
};
export const RIDE_POST_CTA: Record<RideOfferKind, string> = {
  car: 'Offer seats',
  motorbike: 'Offer seats',
  need_ride: 'Find a ride',
  transport_lead: 'Find a ride',
};

const seatsLine = (kind: RideOfferKind, seats: number): string => {
  if (kind === 'car') return `I'm driving and have ${seats} free seat${seats === 1 ? '' : 's'}.`;
  if (kind === 'motorbike') return `I'm going by motorbike and can take ${seats} passenger${seats === 1 ? '' : 's'}.`;
  return kind === 'transport_lead' ? "I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here." : 'I need a ride.';
};

/** The sentence the post starts with, shown to the person before they post (the one source for the preview and the post). */
export const ridePostLead = (kind: RideOfferKind, seats: number): string => seatsLine(kind, seats);

/** The post: the person's own words, led by the one fact the form already knows (seats, or that a ride is needed). */
export function composeRidePost(kind: RideOfferKind, seats: number, text: string): string {
  return `${ridePostLead(kind, seats)} ${text.trim()}`.trim();
}

/** The muted line above the text box: what the post will start with. */
export const ridePostPreview = (kind: RideOfferKind, seats: number): string => `Posted as: \u201C${ridePostLead(kind, seats)} \u2026\u201D`;

export const RIDE_TEXT_LABEL = 'Your message';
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

/** Under the WhatsApp link on the registered screen of a hike with rides (the Event chat link sits beside it). */
export const RIDES_NEWS_LINE = 'Last-minute news on the day.';

/** The action block's words (every event has an event chat). */
export const EVENT_CHAT_LABEL = 'Event chat';
