/**
 * @file preparation-mark.ts
 * @description P1855: is this event's preparation required or optional? ONE function of the event, read by every screen that says
 * so. It sets the mark only: it stops nobody (the room's gate is `gatesRoomOnPreparation`), and it is not PrepBlock's `required`
 * switch, which also hides the reminder and shows the mastermind's canvas words. If a host later chooses directly, it is read here.
 */
import type { Event } from '@/app/types';
import { hikeAsksBeforeSeat } from '../form-first';
import { offersPreparation, recipeForEvent } from '../series-recipes';

export type PreparationMark = 'required' | 'optional';

type MarkedEvent = Pick<Event, 'preparationEnabled' | 'seriesSlug' | 'flow' | 'hikeRegistration'> | null | undefined;

/** null: the event has no preparation. */
export function preparationMark(event: MarkedEvent): PreparationMark | null {
  if (!offersPreparation(event)) return null;
  if (recipeForEvent(event).registration === 'hike') return hikeAsksBeforeSeat(event) ? 'required' : 'optional';
  return 'required'; // a Clarity Night with preparation on; a mastermind, wherever its canvas is made
}
