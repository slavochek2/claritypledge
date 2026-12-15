/**
 * @file ride-offer-service.ts
 * @description P1811: the registrant's own ride answers for a hike (event_hike_answers, RLS: own row or the event's host), and
 * the two ways an offer ends. Posting is one server call that sends the message as this person and records it together, so a
 * repeated tap never posts twice. Nothing else in the app sends a chat message for someone.
 */
import { supabase } from '@/lib/supabase';
import { guardSeatWrite } from '@/lib/session-guard';
import { throwDbError } from './db-error-logger';
import type { HikeHelp, HikeTransport } from './hike-answer-model';

export interface MyRideAnswers {
  transport: HikeTransport | null;
  freeSeats: number | null;
  help: HikeHelp | null;
  /** Null until the person posted or said "Not now". */
  rideOffer: 'posted' | 'dismissed' | null;
}

/** Null when this person has no answers for the event (not registered, or registered without the form). */
export async function getMyRideAnswers(eventId: string, profileId: string): Promise<MyRideAnswers | null> {
  const { data, error } = await supabase
    .from('event_hike_answers')
    .select('transport, free_seats, help, ride_offer')
    .eq('event_id', eventId)
    .eq('profile_id', profileId)
    .maybeSingle();
  if (error) throwDbError('getMyRideAnswers', error, 'Failed to read the ride answers');
  if (!data) return null;
  return {
    transport: data.transport as HikeTransport | null,
    freeSeats: data.free_seats as number | null,
    help: data.help as HikeHelp | null,
    rideOffer: data.ride_offer as MyRideAnswers['rideOffer'],
  };
}

/** Never act as somebody other than the person on screen (another tab may have signed someone else in): then nothing is sent. */
async function guardPerson(profileId: string): Promise<void> {
  if (!(await guardSeatWrite(profileId))) throw new Error('The sign-in could not be checked');
}

/** Posts the text in the event chat as this person; resolves with the chat's id (also when it was already posted). */
export async function postRideOffer(eventId: string, profileId: string, body: string): Promise<string> {
  await guardPerson(profileId);
  const { data, error } = await supabase.rpc('post_ride_offer', { p_event: eventId, p_body: body });
  if (error) throwDbError('postRideOffer', error, 'Failed to post the ride');
  if (typeof data !== 'string') throw new Error('post_ride_offer returned no chat');
  return data;
}

/** "Not now": the offer does not come back for this registration. */
export async function dismissRideOffer(eventId: string, profileId: string): Promise<void> {
  await guardPerson(profileId);
  const { error } = await supabase.rpc('dismiss_ride_offer', { p_event: eventId });
  if (error) throwDbError('dismissRideOffer', error, 'Failed to save the answer');
}
