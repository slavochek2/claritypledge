/**
 * @file ride-offer.ts
 * @description P1811: the rules and words of a hike whose rides are arranged in the hike chat. Pure: which events do it, which
 * offer a person's answers call for, and the text the offer writes for them. The server applies the same rules in
 * post_ride_offer (supabase/migrations/20261214161046_p1811_rides_in_the_hike_chat.sql).
 */
import { hikeAsksOf, type HikeHelp, type HikeTransport } from '@/app/data/hike-answer-model';
import { recipeForEvent } from '../series-recipes';

type RideEvent = { flow?: string | null; seriesSlug?: string | null; hikeRegistration?: string | null; ridesInChat?: boolean } | null | undefined;

/** The one client rule: the host's switch is on, the event is a hike, and its form asks how people are coming. */
export const ridesInChat = (e: RideEvent): boolean =>
  !!e && e.ridesInChat === true && recipeForEvent(e).registration === 'hike' && hikeAsksOf(e).transport;

export type RideOfferKind = 'car' | 'motorbike' | 'need_ride' | 'transport_lead';

/** The offer these answers call for, or null (on foot, by bicycle, no free seats, transport not asked). */
export function rideOfferKind(a: { transport: HikeTransport | null; freeSeats: number | null; help: HikeHelp | null }): RideOfferKind | null {
  if (a.transport === 'need_ride') return a.help === 'transport_lead' ? 'transport_lead' : 'need_ride';
  if (a.transport === 'car' || a.transport === 'motorbike') return (a.freeSeats ?? 0) >= 1 ? a.transport : null;
  return null;
}

/** A driver says where and when they leave; a person who needs a ride says only where they come from. */
export const asksTime = (kind: RideOfferKind): boolean => kind === 'car' || kind === 'motorbike';

/** Spec table, Solution 3 (founder decision on the final words pending). */
export const RIDE_OFFER_TITLE: Record<RideOfferKind, string> = {
  car: 'Post your free seats in the hike chat?',
  motorbike: 'Offer a ride on your motorbike in the hike chat?',
  need_ride: 'Post that you need a ride?',
  transport_lead: "Tell the group you're the transport lead?",
};

const leaving = (place: string, time: string): string => {
  if (place && time) return ` Leaving from ${place} at ${time}.`;
  if (place) return ` Leaving from ${place}.`;
  return time ? ` Leaving at ${time}.` : '';
};

/** The post, from what the person typed. A field left empty drops its words: no blank is ever written. */
export function composeRidePost(kind: RideOfferKind, seats: number, rawPlace: string, rawTime: string): string {
  const place = rawPlace.trim();
  const time = rawTime.trim();
  const from = place ? ` Coming from ${place}.` : '';
  switch (kind) {
    case 'car':
      return `I'm driving and have ${seats} free seat${seats === 1 ? '' : 's'}.${leaving(place, time)}`;
    case 'motorbike':
      return `I'm going by motorbike and can take ${seats} passenger${seats === 1 ? '' : 's'}.${leaving(place, time)}`;
    case 'need_ride':
      return `I need a ride.${from}`;
    case 'transport_lead':
      return `I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here.${from}`;
  }
}

// ─── Words (builder's, founder decision pending, unless marked) ───

export const RIDE_PLACE_LABEL = { drive: 'Leaving from', ride: 'Coming from' } as const;
export const RIDE_TIME_LABEL = 'Leaving at';
export const RIDE_PLACE_PLACEHOLDER = 'e.g. Nimman';
export const RIDE_TIME_PLACEHOLDER = 'e.g. 7:00';
export const RIDE_TEXT_LABEL = 'Your message';
export const RIDE_POST_CTA = 'Post in the hike chat';
/** Spec, Solution 3. */
export const RIDE_NOT_NOW = 'Not now';
export const RIDE_POST_FAILED = 'Could not post. Your text is still here, please try again.';
export const RIDE_TEXT_EMPTY = 'Your message was empty, so nothing was posted. Here is our suggestion again.';
export const RIDE_DISMISS_FAILED = 'Could not save. Please try again.';

/** Founder 2026-12-09, verbatim: the WhatsApp line on a hike with the switch on. "hike chat" is the link to it. */
export const RIDES_GROUP_LINE = {
  before: 'Announcements, photos, and last-minute messages on the day. Rides: in the ',
  /** No WhatsApp link on screen: only the half that is still true. */
  beforeAlone: 'Rides: in the ',
  link: 'hike chat',
  after: '.',
} as const;
export const RIDES_CHAT_FAILED = 'Could not open the hike chat. Please try again.';
/** Before registering: the founder's locked line, with its second half replaced by the line above. */
export const RIDES_LOCKED_LINE =
  "Register and you'll get an invitation to our private WhatsApp group, right here. Announcements, photos, and last-minute messages on the day. Rides are arranged in the hike chat.";

/** The host's switch on Edit event (label: spec, Solution 2). */
export const RIDES_SWITCH_LABEL = 'Arrange rides in the hike chat';
export const RIDES_SWITCH_HELP =
  'People are offered to post their free seats, or that they need a ride, in the hike chat. If the description says to use WhatsApp for rides, change that line too.';
