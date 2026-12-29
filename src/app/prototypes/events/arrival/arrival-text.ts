/**
 * P1380: the arrival question's text rules. The emails apply the same rules server-side
 * (supabase/functions/_shared/event-links.ts) — both are pinned by their own tests to the same
 * examples, so a drift shows up as a failing test on one side.
 */

/** A location that is an http(s) URL is an online event: no arrival question. */
import { uiLocale } from '@/i18n/format';
import { t } from '@lingui/core/macro';
export function isOnlineLocation(location: string | null | undefined): boolean {
  if (!location) return false;
  try {
    const u = new URL(location.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** "Zuzalu library, 4Seas Nimman, …" → "Zuzalu library"; null when that part is not a place name. */
export function venueName(location: string | null | undefined): string | null {
  if (!location || isOnlineLocation(location)) return null;
  const comma = location.indexOf(',');
  if (comma <= 0) return null;
  const first = location.slice(0, comma).trim();
  if (!first || /^\d/.test(first)) return null;
  return first;
}

export function arrivalQuestion(location: string | null | undefined): string {
  const venue = venueName(location);
  return venue ? t`Have you arrived at ${venue}?` : t`Have you arrived?`;
}

function formatTime(d: Date, tz: string | undefined): string {
  try {
    return d.toLocaleTimeString(uiLocale('en-GB'), { ...(tz ? { timeZone: tz } : {}), hour: '2-digit', minute: '2-digit' });
  } catch {
    return d.toISOString().slice(11, 16);
  }
}

/**
 * The "we start sharp" line (founder, 2026-10-02 wording).
 * `timeZone` omitted = the viewer's own zone, which is how every other time on these pages is
 * shown (the event card beside it) — the two must never disagree on one screen. Emails pass
 * the event's zone instead (no viewer zone on the server), as all event emails do.
 */
export function onTimeLine(datetime: string, timeZone?: string): string {
  // Founder, 2026-10-02: one short line, no doors time, no rounds.
  return t`We start at ${formatTime(new Date(datetime), timeZone)} sharp.`;
}

/**
 * P1542 founder round 3: a hike states its meeting time plainly, with the meeting point when there is one
 * ("sharp" is Clarity Night's tone). `place` is the hike's meeting-place name, else the venue part of the location.
 */
export function meetLine(datetime: string, place: string | null | undefined, timeZone?: string): string {
  const time = formatTime(new Date(datetime), timeZone);
  return place ? t`We meet at ${time} at ${place}.` : t`We meet at ${time}.`;
}

/** The room asks "Have you arrived?" from an hour before the start until the event ends. */
export const ARRIVAL_OPENS_BEFORE_MS = 60 * 60 * 1000;
export function arrivalWindowOpen(
  event: { datetime: string; durationMinutes?: number },
  now: Date = new Date(),
): boolean {
  const start = new Date(event.datetime).getTime();
  const end = start + (event.durationMinutes ?? 60) * 60 * 1000;
  return now.getTime() >= start - ARRIVAL_OPENS_BEFORE_MS && now.getTime() <= end;
}

export function mapsUrl(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
}

/** P1380: "Arrived 18:22" in the viewer's zone (the host's marks). */
export function arrivedLabel(arrivedAt: string, timeZone?: string): string {
  try {
    const time = new Date(arrivedAt).toLocaleTimeString(uiLocale('en-GB'), { ...(timeZone ? { timeZone } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return t`Arrived ${time}`;
  } catch {
    return t`Arrived`;
  }
}
