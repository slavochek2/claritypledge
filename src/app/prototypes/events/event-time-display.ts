/**
 * @file event-time-display.ts
 * @description P1833: one place that decides how an event's time reads for the viewer.
 * Online events show the visitor's browser-zone time, labelled "your time", plus the host's
 * time when the two UTC offsets differ at the event instant. In-person events keep the host zone.
 */
import { formatLocalDate, formatLocalTime } from '@/app/utils/format-time';
import { getTimezoneLabel } from './utils';

export interface EventTimeDisplay {
  /** IANA zone the visitor-facing date/time strings are rendered in. */
  displayTz: string;
  /** Long date, e.g. "Saturday, December 12, 2026" (detail page). */
  dateLong: string;
  /** Short date, e.g. "Dec 12" (list rows). */
  dateShort: string;
  /** Start time, e.g. "8:00 AM". */
  timeStart: string;
  /** End time, only when `end` was given. */
  timeEnd: string | null;
  /** Zone label: "your time", "Berlin time", or the in-person "UTC+7 Bangkok" form. */
  label: string;
  /** "(2:00 PM Bangkok, host time)" when the host's offset differs; otherwise null. */
  hostPart: string | null;
}

function offsetAt(tz: string, at: Date): string | null {
  try {
    return (
      new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value ?? null
    );
  } catch {
    return null;
  }
}

function dayKey(tz: string, at: Date): string {
  return at.toLocaleDateString('en-CA', { timeZone: tz });
}

function cityOf(tz: string): string {
  return tz.split('/').pop()?.replace(/_/g, ' ') ?? tz;
}

export function getEventTimeDisplay(
  start: Date,
  opts: { hostTz: string | null | undefined; isOnline: boolean; visitorTz?: string; end?: Date },
): EventTimeDisplay {
  const { isOnline, end } = opts;
  const hostTz = opts.hostTz?.trim() || null;
  const visitorTz = isOnline
    ? opts.visitorTz || Intl.DateTimeFormat().resolvedOptions().timeZone || hostTz || 'UTC'
    : hostTz || 'America/Los_Angeles';
  const displayTz = visitorTz;

  const base = {
    displayTz,
    dateLong: formatLocalDate(start, { showYear: true, timeZone: displayTz }),
    dateShort: start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: displayTz }),
    timeStart: formatLocalTime(start, { timeZone: displayTz }),
    timeEnd: end ? formatLocalTime(end, { timeZone: displayTz }) : null,
  };

  if (!isOnline) {
    return { ...base, label: getTimezoneLabel(displayTz, start), hostPart: null };
  }

  const cityLabel = `${cityOf(displayTz)} time`;
  if (!hostTz) return { ...base, label: cityLabel, hostPart: null };

  const visitorOffset = offsetAt(displayTz, start);
  const hostOffset = offsetAt(hostTz, start);
  if (!visitorOffset || !hostOffset || visitorOffset === hostOffset) {
    return { ...base, label: cityLabel, hostPart: null };
  }

  const hostTime = formatLocalTime(start, { timeZone: hostTz });
  const weekday =
    dayKey(hostTz, start) !== dayKey(displayTz, start)
      ? ` ${start.toLocaleDateString('en-US', { weekday: 'short', timeZone: hostTz })}`
      : '';
  return {
    ...base,
    label: 'your time',
    hostPart: `(${hostTime}${weekday} ${cityOf(hostTz)}, host time)`,
  };
}
