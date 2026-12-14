/**
 * @file event-flow-row.ts
 * @description P1529: the two columns that decide an event's flow, as read from `events` and as the app holds them.
 * P1675 R18: also the hike's before-the-seat preset (absent means all), so events-service-real.ts (over the size limit) does not grow.
 */
import { hikeRegistrationOf, type HikeRegistration } from './hike-answer-model';
import { demoFilmOf, type DemoFilmChoice } from './meeting-question-model';
import { meetingModeOf, type EventMeetingMode } from '@/app/types/event-fields';

export interface EventFlowRow {
  series_slug?: string | null;
  flow?: string | null;
  hike_registration?: string | null; // P1675 R18
  rides_in_chat?: boolean | null; // P1811
  meeting_mode?: string | null; // P1746
  demo_film?: string | null; // P1819
  shows_meeting_kinds?: boolean | null; // P1819
  asks_meeting_questions?: boolean | null; // P1819
}

export function eventFlowFields(row: EventFlowRow): {
  seriesSlug?: string;
  flow: string | null;
  hikeRegistration: HikeRegistration;
  ridesInChat: boolean;
  meetingMode: EventMeetingMode;
  demoFilm: DemoFilmChoice | null;
  showsMeetingKinds: boolean;
  asksMeetingQuestions: boolean;
} {
  return {
    seriesSlug: row.series_slug ?? undefined,
    flow: row.flow ?? null,
    hikeRegistration: hikeRegistrationOf({ hikeRegistration: row.hike_registration }), // P1675 R18: absent means all
    ridesInChat: row.rides_in_chat === true, // P1811
    meetingMode: meetingModeOf(row.meeting_mode), // P1746
    demoFilm: demoFilmOf(row.demo_film), // P1819: anything but a known key reads as no film
    showsMeetingKinds: row.shows_meeting_kinds === true, // P1819
    asksMeetingQuestions: row.asks_meeting_questions === true, // P1819
  };
}
