/**
 * @file ride-offer.ts
 * @description P1811: the rules and words of a hike whose rides are arranged in the event chat. Pure: which events do it, which
 * offer a person's answers call for, and the text it starts them with. The server applies the same rules in
 * post_ride_offer (supabase/migrations/20261214161046_p1811_rides_in_the_hike_chat.sql).
 */
import { copyOf, follow } from '@/i18n/copy';
import { plural, t } from '@lingui/core/macro';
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
export const RIDE_OFFER_TITLE: Record<RideOfferKind, string> = copyOf(() => ({
  car: t`Offer your free seats`,
  motorbike: t`Offer your free seats`,
  need_ride: t`Find a ride`,
  transport_lead: t`Find a ride`,
}));
/** The question above the text box; it stays in view while the person writes. */
export const RIDE_QUESTION: Record<RideOfferKind, string> = copyOf(() => ({
  car: t`Where do you leave from, and when?`,
  motorbike: t`Where do you leave from, and when?`,
  need_ride: t`Where can you be picked up, and when?`,
  transport_lead: t`Where can you be picked up, and when?`,
}));
/** P1855 (founder, 2026-12-16): the button says what it does, for drivers and riders alike. */
export let RIDE_POST_CTA = follow(() => t`Post in event chat`, (words) => { RIDE_POST_CTA = words; });

const seatsLine = (kind: RideOfferKind, seats: number): string => {
  if (kind === 'car') return plural(seats, { one: "I'm driving and have # free seat.", other: "I'm driving and have # free seats." });
  if (kind === 'motorbike') return plural(seats, { one: "I'm going by motorbike and can take # passenger.", other: "I'm going by motorbike and can take # passengers." });
  return kind === 'transport_lead' ? t`I need a ride too, and I'm the transport lead for this hike. If you need a ride, reply here.` : t`I need a ride.`;
};

/** What the text box starts with: the one fact the form already knows. The person changes it or adds to it as they like, and
 *  exactly what is in the box is posted (P1855, founder, 2026-12-16: never put words in their mouth). */
export const rideDraft = (kind: RideOfferKind, seats: number): string => `${seatsLine(kind, seats)} `;

export let RIDE_NOT_NOW = follow(() => t`Not now`, (words) => { RIDE_NOT_NOW = words; });
export let RIDE_POST_FAILED = follow(() => t`Could not post. Your text is still here, please try again.`, (words) => { RIDE_POST_FAILED = words; });
export let RIDE_TEXT_EMPTY = follow(() => t`Write where and when first.`, (words) => { RIDE_TEXT_EMPTY = words; });
export let RIDE_DISMISS_FAILED = follow(() => t`Could not save. Please try again.`, (words) => { RIDE_DISMISS_FAILED = words; });

/** The line under the WhatsApp link on an event with rides. "event chat" is the link to it. */
export const RIDES_GROUP_LINE = copyOf(() => ({
  before: t`Last-minute news on the day. Rides: in the `,
  /** No WhatsApp link on screen: only the half that is still true. */
  beforeAlone: t`Rides: in the `,
  link: t`event chat`,
  after: '.',
} as const));
export let RIDES_CHAT_FAILED = follow(() => t`Could not open the event chat. Please try again.`, (words) => { RIDES_CHAT_FAILED = words; });
/** Before registering: the founder's locked line, with its second half replaced by the line above. */
export let RIDES_LOCKED_LINE =
  follow(() => t`Register and you'll get an invitation to our private WhatsApp group, right here. Announcements, photos, and last-minute messages on the day. Rides are arranged in the event chat.`, (words) => { RIDES_LOCKED_LINE = words; });

/** P1855: on the confirmation, where a posted ride card was. "event chat" is the link to it. */
export const RIDE_POSTED = copyOf(() => ({ before: t`Posted in the `, link: t`event chat` } as const));

/** P1855 (founder, 2026-12-16): the registration form's lines, for the person who needs a ride and for a driver with free seats. */
export let RIDE_FORM_NEED_LINE = follow(() => t`After you register, you can post in the event chat that you need a ride.`, (words) => { RIDE_FORM_NEED_LINE = words; });
export let RIDE_FORM_SEATS_LINE = follow(() => t`After you register, you can post your free seats in the event chat.`, (words) => { RIDE_FORM_SEATS_LINE = words; });

/** The action block's words (every event has an event chat). */
export let EVENT_CHAT_LABEL = follow(() => t`Event chat`, (words) => { EVENT_CHAT_LABEL = words; });
