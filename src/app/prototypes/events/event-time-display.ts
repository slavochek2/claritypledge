/**
 * @file event-time-display.ts
 * @description P1833: one place that decides how an event's time reads for the viewer.
 * Online events show the visitor's browser-zone time, labelled "your time", plus the host's
 * time when the two UTC offsets differ at the event instant. In-person events keep the host zone.
 */
import { uiLocale, MACHINE_LOCALE } from '@/i18n/format';
import { t } from '@lingui/core/macro';
import { formatLocalDate, formatLocalTime } from '@/app/utils/format-time';
import { formatTime, getTimezoneLabel } from './utils';

export interface EventTimeDisplay {
  /** IANA zone the visitor-facing date/time strings are rendered in. */
  displayTz: string;
  /** Long date, e.g. "Saturday, December 12, 2026" (detail page). */
  dateLong: string;
  /** Short date, e.g. "Dec 12" (list rows). */
  dateShort: string;
  /** Start time, e.g. "8:00 AM", or "08:00" with `clock24`. */
  timeStart: string;
  /** End time, only when `end` was given. */
  timeEnd: string | null;
  /** Zone label: "your time" beside a host time, "Berlin time" when both clocks agree, or the in-person "UTC+7 Bangkok" form. */
  label: string;
  /** "(2:00 PM Bangkok, host time)" when the host's offset differs; otherwise null. */
  hostPart: string | null;
  /** True when the visitor's own clock reads another time than the event's zone at that moment. */
  clocksDiffer: boolean;
}

function offsetAt(tz: string, at: Date): string | null {
  try {
    return (
      new Intl.DateTimeFormat(MACHINE_LOCALE, { timeZone: tz, timeZoneName: 'shortOffset' })
        .formatToParts(at)
        .find((p) => p.type === 'timeZoneName')?.value ?? null
    );
  } catch {
    return null;
  }
}

function validTz(tz: string | null | undefined): string | null {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat(MACHINE_LOCALE, { timeZone: tz });
    return tz;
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
  /** `clock24`: times as the event cards write them ("14:00"); the event page keeps "2:00 PM". */
  opts: { hostTz: string | null | undefined; isOnline: boolean; visitorTz?: string; end?: Date; clock24?: boolean },
): EventTimeDisplay {
  const { isOnline, end } = opts;
  const timeIn = (at: Date, timeZone: string) => (opts.clock24 ? formatTime(at, timeZone) : formatLocalTime(at, { timeZone }));
  // An invalid zone string (bad DB value) would make every Intl call below throw and crash the page.
  const hostTz = validTz(opts.hostTz?.trim()) || null;
  const browserTz = validTz(opts.visitorTz) || validTz(Intl.DateTimeFormat().resolvedOptions().timeZone) || 'UTC';
  // In-person with no host zone keeps the pre-P1833 behaviour: browser-local time, never a made-up zone.
  const displayTz = isOnline ? browserTz : hostTz || browserTz;

  const visitorOffset = offsetAt(browserTz, start);
  const hostOffset = hostTz ? offsetAt(hostTz, start) : null;
  const clocksDiffer = !!visitorOffset && !!hostOffset && visitorOffset !== hostOffset;

  const base = {
    clocksDiffer,
    displayTz,
    dateLong: formatLocalDate(start, { showYear: true, timeZone: displayTz }),
    dateShort: start.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric', timeZone: displayTz }),
    timeStart: timeIn(start, displayTz),
    timeEnd: end ? timeIn(end, displayTz) : null,
  };

  if (!isOnline) {
    return { ...base, label: getTimezoneLabel(displayTz, start), hostPart: null };
  }

  const cityLabel = t`${cityOf(displayTz)} time`;
  if (!hostTz || !clocksDiffer) {
    return { ...base, label: cityLabel, hostPart: null };
  }

  const hostTime = timeIn(start, hostTz);
  const weekday =
    dayKey(hostTz, start) !== dayKey(displayTz, start)
      ? ` ${start.toLocaleDateString(uiLocale(), { weekday: 'short', timeZone: hostTz })}`
      : '';
  return {
    ...base,
    label: t`your time`,
    hostPart: t`(${hostTime}${weekday} ${cityOf(hostTz)}, host time)`,
  };
}
