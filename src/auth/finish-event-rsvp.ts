/**
 * @file finish-event-rsvp.ts
 * @description The sign-in callback's event step (P61): someone who pressed Register, then signed up or signed in, gets their place
 * here and is sent on. Moved out of AuthCallbackPage.tsx, which is over the size limit (P1566, P1855). Where they go is
 * `autoRsvpDestination`'s answer; this is the part that writes as them and navigates.
 */
import type { NavigateFunction } from "react-router-dom";
import { rsvpToEvent } from "@/app/data/api";
import { registerForEvent } from "@/app/data/event-registration";
import { joinWaitingList } from "@/app/data/event-waitlist";
import { takeWaitlistIntent } from "@/app/data/waitlist-intent";
import { eventRedirectParts, JUST_REGISTERED, registrationLanding } from "@/app/prototypes/events/registration-landing";
import { isSessionMismatch, type SeatAction } from "@/lib/session-guard";
import { autoRsvpDestination } from "./auto-rsvp-destination";

/** True when the person was sent somewhere; false leaves the callback's normal redirect to it. */
export async function finishEventRsvp({ redirectPath, registrationSource, userId, navigate, signInAgain }: {
  redirectPath: string;
  registrationSource: unknown;
  userId: string;
  navigate: NavigateFunction;
  signInAgain: (eventSlug: string, action?: SeatAction, returnTo?: string | null) => Promise<void>;
}): Promise<boolean> {
  // P1855: the slug from the path alone; the address can carry the room the person came from (?returnTo=).
  const { slug, returnTo } = eventRedirectParts(redirectPath);
  if (!slug) return false;
  try {
    const destination = await autoRsvpDestination(
      slug, registrationSource,
      (event) => rsvpToEvent(event.id, userId, slug), // P1603: the link, for a hidden event
      (event, answers) => registerForEvent(event, userId, answers), // P1529 D24: the answers saved before sign-up
      userId,
      returnTo,
      // P1927: a one-tap event that is full: a person who asked for the list before signing in joins it (no answers).
      async (event) => { if (takeWaitlistIntent(event.slug)) await joinWaitingList(event.slug, userId); },
    );
    if (!destination) return false;
    const landed = destination === registrationLanding(slug, returnTo);
    navigate(destination, { replace: true, ...(landed ? { state: JUST_REGISTERED } : {}) });
    return true;
  } catch (error) {
    // P1441: the client could not act as this person, so no RSVP was sent. Ask them to sign in again; the login link carries
    // the same redirect + action, and the callback completes the RSVP after that sign-in.
    if (isSessionMismatch(error)) {
      await signInAgain(slug, 'rsvp', returnTo);
      return true;
    }
    console.error('❌ Error during auto-RSVP:', error);
    return false;
  }
}
