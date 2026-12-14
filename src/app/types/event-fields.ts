/**
 * Fields of `Event` (./index.ts) that say which series and which organising group an event belongs to, and whether it is hidden. Kept in this
 * sibling module so index.ts, which is over the size limit (P1566 quality ratchet), does not grow.
 */
export type EventStatus = 'upcoming' | 'completed' | 'cancelled';

/** P1746: explicit meeting mode — replaces guessing online events from location text. */
export type EventMeetingMode = 'in_person' | 'online_cp' | 'online_external';
export const DEFAULT_MEETING_MODE: EventMeetingMode = 'in_person';

/** The meeting_mode column value as the app holds it; anything unknown reads as the default. */
export function meetingModeOf(raw: string | null | undefined): EventMeetingMode {
  if (raw === 'online_cp' || raw === 'online_external' || raw === 'in_person') return raw;
  return DEFAULT_MEETING_MODE;
}

export interface EventGroupFields {
  /** P1403: series key (e.g. 'social-hike'). Selects the hike layout — never the title. Read-only. */
  seriesSlug?: string;
  /** P1529 D8: the host's per-event flow choice; null/absent = the series decides. Read through `eventFlow`, never directly. */
  flow?: string | null;
  /** P1542 round 10b: the organising group's id (null: no group). Read-only; undefined where a read did not carry it. */
  orgId?: string | null;
  /** P1603: a hidden event: not in any global list, readable only by its host, the registered, and whoever holds the link. */
  isHidden?: boolean;
  /** P1529 E1: where the Clarity Canvas is made: 'before' (a preparation step at home) or 'at_event' (together at the event, default). */
  canvasTiming?: CanvasTiming;
  /** P1746: in_person | online_cp | online_external (default 'in_person'). */
  meetingMode?: EventMeetingMode;
  /** P1819: which demo film the page shows ('short' = super-short cut with a link to the full one); null = none. A key, never a URL. */
  demoFilm?: 'short' | 'full' | null;
  /** P1819: the page shows the five dimensions of a high-stakes meeting and the meeting kinds. */
  showsMeetingKinds?: boolean;
  /** P1819: registering asks LinkedIn (when missing), hosting frequency and up to three meeting kinds. Clarity-night events only. */
  asksMeetingQuestions?: boolean;
}

export type CanvasTiming = 'before' | 'at_event';
export const DEFAULT_CANVAS_TIMING: CanvasTiming = 'at_event';

/** The column's value as the app holds it; anything unknown reads as the default. */
export function canvasTimingOf(raw: string | null | undefined): CanvasTiming {
  return raw === 'before' ? 'before' : DEFAULT_CANVAS_TIMING;
}

/** P1675 R18: what a hike asks before the seat. Absent means 'all'. Lives here so types/index.ts does not grow. */
export interface HikeAsksFields {
  hikeRegistration?: 'optional' | 'when' | 'when_transport' | 'all';
  /** P1811: rides are arranged in the event chat (read it through ridesInChat in rides/ride-offer.ts). */
  ridesInChat?: boolean;
}

/** The column behind HikeAsksFields, as stored on `events`. */
export interface DbHikeAsksFields {
  hike_registration?: 'optional' | 'when' | 'when_transport' | 'all';
  rides_in_chat?: boolean; // P1811
  meeting_mode?: EventMeetingMode | null;
  demo_film?: string | null; // P1819
  shows_meeting_kinds?: boolean | null; // P1819
  asks_meeting_questions?: boolean | null; // P1819
}
