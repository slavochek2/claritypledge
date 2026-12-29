// Shared utilities for events prototype
import { uiLocale, MACHINE_LOCALE } from '@/i18n/format';
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { EventMeetingMode } from '@/app/types';

// ============= SHARED CONSTANTS =============

/**
 * Duration options for event forms (stored in minutes)
 */
export const DURATIONS = copyOf(() => ([
  { value: 30, label: t`30 minutes` },
  { value: 60, label: t`1 hour` },
  { value: 90, label: t`1.5 hours` },
  { value: 120, label: t`2 hours` },
  { value: 180, label: t`3 hours` },
  { value: 240, label: t`4 hours` },
  { value: 1440, label: t`All day` },
] as const));

/**
 * Comprehensive timezone list with UTC offsets and major cities
 * Format: "(UTC±HH:MM) Region - Cities"
 */
export const TIMEZONES = copyOf(() => ([
  // UTC-12 to UTC-8
  { value: 'Pacific/Midway', label: t`(UTC-11:00) Midway Island, Samoa` },
  { value: 'Pacific/Honolulu', label: t`(UTC-10:00) Hawaii - Honolulu` },
  { value: 'America/Anchorage', label: t`(UTC-09:00) Alaska - Anchorage` },
  { value: 'America/Los_Angeles', label: t`(UTC-08:00) Pacific Time - Los Angeles, Seattle, Vancouver` },

  // UTC-7 to UTC-5
  { value: 'America/Denver', label: t`(UTC-07:00) Mountain Time - Denver, Phoenix, Calgary` },
  { value: 'America/Chicago', label: t`(UTC-06:00) Central Time - Chicago, Houston, Mexico City` },
  { value: 'America/New_York', label: t`(UTC-05:00) Eastern Time - New York, Toronto, Miami` },

  // UTC-4 to UTC-2
  { value: 'America/Halifax', label: t`(UTC-04:00) Atlantic Time - Halifax, Puerto Rico` },
  { value: 'America/Sao_Paulo', label: t`(UTC-03:00) South America - São Paulo, Buenos Aires` },

  // UTC±0
  { value: 'UTC', label: t`(UTC+00:00) UTC - Coordinated Universal Time` },
  { value: 'Europe/London', label: t`(UTC+00:00) UK & Ireland - London, Dublin` },

  // UTC+1 to UTC+3
  { value: 'Europe/Paris', label: t`(UTC+01:00) Central Europe - Paris, Berlin, Amsterdam, Rome` },
  { value: 'Europe/Helsinki', label: t`(UTC+02:00) Eastern Europe - Helsinki, Kyiv, Athens, Cairo` },
  { value: 'Europe/Moscow', label: t`(UTC+03:00) Moscow, Istanbul, Riyadh, Nairobi` },

  // UTC+4 to UTC+5:30
  { value: 'Asia/Dubai', label: t`(UTC+04:00) Gulf - Dubai, Abu Dhabi, Baku` },
  { value: 'Asia/Karachi', label: t`(UTC+05:00) Pakistan - Karachi, Islamabad` },
  { value: 'Asia/Kolkata', label: t`(UTC+05:30) India - Mumbai, Delhi, Bangalore, Kolkata` },

  // UTC+6 to UTC+7
  { value: 'Asia/Dhaka', label: t`(UTC+06:00) Bangladesh - Dhaka` },
  { value: 'Asia/Bangkok', label: t`(UTC+07:00) Indochina - Bangkok, Ho Chi Minh, Jakarta` },

  // UTC+8 to UTC+9
  { value: 'Asia/Singapore', label: t`(UTC+08:00) Singapore, Hong Kong, Kuala Lumpur, Perth` },
  { value: 'Asia/Shanghai', label: t`(UTC+08:00) China - Beijing, Shanghai, Taipei` },
  { value: 'Asia/Tokyo', label: t`(UTC+09:00) Japan & Korea - Tokyo, Seoul` },

  // UTC+10 to UTC+12
  { value: 'Australia/Sydney', label: t`(UTC+10:00) Eastern Australia - Sydney, Melbourne` },
  { value: 'Pacific/Auckland', label: t`(UTC+12:00) New Zealand - Auckland, Wellington` },
] as const));

// ============= FORMATTING FUNCTIONS =============

/**
 * Format duration in minutes to human-readable string
 */
export function formatDuration(minutes: number): string {
  if (minutes >= 1440) return t`All day`;
  if (minutes >= 60) {
    const hours = minutes / 60;
    return hours === 1 ? t`1 hour` : t`${hours} hours`;
  }
  return t`${minutes} minutes`;
}

/**
 * Format a date for display (e.g., "Monday, January 20, 2026")
 */
export function formatDate(date: Date): string {
  return date.toLocaleDateString(uiLocale(), {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

/** The calendar day `at` falls on in `timeZone` (the browser's when omitted), as a number that grows by one a day. */
function dayNumber(at: Date, timeZone?: string): number {
  if (Number.isNaN(at.getTime())) return NaN; // Intl would throw, and one broken date would take the whole list down
  const parts = new Intl.DateTimeFormat(MACHINE_LOCALE, { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day')) / 86_400_000;
}

/**
 * Format a date for card display with Today/Tomorrow support.
 * P1839: with `timeZone`, both the date and "today" are read in that zone; without it, the browser's.
 */
export function formatDateShort(date: Date, timeZone?: string): string {
  const daysAhead = dayNumber(date, timeZone) - dayNumber(new Date(), timeZone);

  if (daysAhead === 0) {
    return t`Today`;
  } else if (daysAhead === 1) {
    return t`Tomorrow`;
  } else {
    return date.toLocaleDateString(uiLocale(), {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone
    });
  }
}

/**
 * Format time for display (e.g., "18:00"). 24-hour everywhere (founder, 2026-10-02: "always
 * 24 hour to avoid confusions") — the same clock the event emails and the on-time line use.
 */
export function formatTime(date: Date, timeZone?: string): string {
  return date.toLocaleTimeString(uiLocale('en-GB'), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
}

/**
 * Format date for ICS file (e.g., "20260120T180000Z")
 */
function formatICSDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

export interface ICSEventData {
  id: string;
  eventId?: string;
  title: string;
  description: string;
  location: string;
  slug: string;
  startDate: Date;
  endDate: Date;
  meetingMode?: EventMeetingMode;
  roomUrl?: string;
}

/** What a calendar's "new event" link needs. Without both dates the person picks the time in the calendar (P1852). */
export type CalendarLinkData = Pick<ICSEventData, 'title' | 'description' | 'location'> & Partial<ICSEventData>;

/**
 * P1746: build the absolute Clarity Pledge meeting room URL for an event.
 */
export function getEventRoomUrl(slug: string, origin?: string, eventId?: string): string {
  const base = (origin || (typeof window !== 'undefined' ? window.location.origin : 'https://claritypledge.com')).replace(/\/+$/, '');
  if (eventId) {
    const code = eventId.replace(/-/g, '').slice(0, 8).toLowerCase();
    if (code) return `${base}/m/${code}`;
  }
  return `${base}/events/${slug}/room`;
}

/**
 * P1352: an event description may carry one explainer image line. Wherever the description
 * leaves the page as plain text (calendar exports), drop it rather than show raw markdown.
 */
export function stripImageMarkdown(text: string): string {
  return text.replace(/!\[[^\]]*\]\([^)]*\)[ \t]*\n?/g, '');
}

/** Truncate a string without splitting a UTF-16 surrogate pair. */
function truncateCodePoints(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  let end = maxChars;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** RFC 5545 §3.3.11 TEXT escaping: backslashes, semicolons, commas, and newlines. */
export function escapeICSText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

function utf8ByteLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * RFC 5545 §3.1 content-line folding: max 75 UTF-8 octets per physical line,
 * folded with CRLF + single space, never splitting a multi-byte UTF-8 character.
 */
export function foldICSLine(line: string, maxOctets = 75): string {
  const chunks: string[] = [];
  let chunkStart = 0;
  let chunkBytes = 0;
  let limit = maxOctets;

  for (let i = 0; i < line.length; ) {
    const cp = line.codePointAt(i)!;
    const charUnits = cp > 0xffff ? 2 : 1;
    const charBytes = utf8ByteLength(cp);

    if (chunkBytes > 0 && chunkBytes + charBytes > limit) {
      chunks.push(line.slice(chunkStart, i));
      chunkStart = i;
      chunkBytes = 0;
      limit = maxOctets - 1;
    }

    chunkBytes += charBytes;
    i += charUnits;
  }

  chunks.push(line.slice(chunkStart));
  return chunks.join('\r\n ');
}

function resolveOnlineCpRoomUrl(event: CalendarLinkData): string | null {
  if (event.meetingMode !== 'online_cp') return null;
  if (event.roomUrl) return event.roomUrl;
  return event.slug ? getEventRoomUrl(event.slug, undefined, event.eventId) : null;
}

function buildCalendarDescription(event: CalendarLinkData,maxLength: number): string {
  const cleaned = stripImageMarkdown(event.description);
  const roomUrl = resolveOnlineCpRoomUrl(event);
  if (!roomUrl) {
    return truncateCodePoints(cleaned, maxLength);
  }
  const body = cleaned.trim();
  if (!body) return roomUrl;
  const separator = '\n\n';
  const remaining = Math.max(0, maxLength - roomUrl.length - separator.length);
  if (remaining === 0) return roomUrl;
  return `${roomUrl}${separator}${truncateCodePoints(body, remaining)}`;
}

/**
 * Pure ICS builder (RFC 5545): truncates before escaping and folds lines at 75 UTF-8 octets.
 */
export function buildICSContent(event: ICSEventData, now: Date = new Date()): string {
  const roomUrl = resolveOnlineCpRoomUrl(event);
  const location = roomUrl ?? event.location;
  const description = buildCalendarDescription(event, 200);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Clarity Pledge//Events//EN', // i18n-ignore: a calendar file's code
    'BEGIN:VEVENT',
    `UID:${event.id}@claritypledge.com`,
    `DTSTAMP:${formatICSDate(now)}`,
    `DTSTART:${formatICSDate(event.startDate)}`,
    `DTEND:${formatICSDate(event.endDate)}`,
    `SUMMARY:${escapeICSText(event.title)}`,
    `DESCRIPTION:${escapeICSText(description)}`,
    `LOCATION:${escapeICSText(location)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return lines.map((line) => foldICSLine(line)).join('\r\n') + '\r\n';
}

/**
 * Generate and download an ICS calendar file
 */
export function downloadICSFile(event: ICSEventData): void {
  const icsContent = buildICSContent(event);
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${event.slug}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Generate Google Calendar URL for an event
 */
export function getGoogleCalendarUrl(event: CalendarLinkData): string {
  const roomUrl = resolveOnlineCpRoomUrl(event);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    ...(event.startDate && event.endDate ? { dates: `${formatICSDate(event.startDate)}/${formatICSDate(event.endDate)}` } : {}),
    details: buildCalendarDescription(event, 500),
    location: roomUrl ?? event.location,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** The query both Outlook doors take. */
function outlookParams(event: CalendarLinkData): string {
  const roomUrl = resolveOnlineCpRoomUrl(event);
  return new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: event.title,
    ...(event.startDate && event.endDate ? { startdt: event.startDate.toISOString(), enddt: event.endDate.toISOString() } : {}),
    body: buildCalendarDescription(event, 500),
    location: roomUrl ?? event.location,
    // Outlook does not promise to read "+" as a space; %20 always is one. A real plus is already %2B here.
  }).toString().replace(/\+/g, '%20');
}

/**
 * Generate Outlook.com (personal) calendar URL for an event
 */
export function getOutlookUrl(event: CalendarLinkData): string {
  return `https://outlook.live.com/calendar/0/deeplink/compose?${outlookParams(event)}`;
}

/**
 * Generate Office 365 (work/school) calendar URL for an event
 */
export function getOffice365Url(event: CalendarLinkData): string {
  return `https://outlook.office.com/calendar/0/deeplink/compose?${outlookParams(event)}`;
}

/**
 * Get a human-readable timezone label from IANA timezone string
 * Shows UTC offset and major city for clarity
 *
 * P1476: the offset is the one the zone has AT `at` (the event's instant), so
 * a Los Angeles event in October reads "UTC-7", not the standard-time "UTC-8".
 * Unknown zones, or an instant Intl cannot format, fall back to the IANA string.
 */
export function getTimezoneLabel(ianaTimezone: string, at: Date): string {
  if (ianaTimezone === 'UTC') return 'UTC';

  const cities: Record<string, string> = {
    // Americas
    'Pacific/Midway': t`Samoa`,
    'Pacific/Honolulu': t`Hawaii`,
    'America/Anchorage': t`Alaska`,
    'America/Los_Angeles': t`Los Angeles`,
    'America/Denver': t`Denver`,
    'America/Chicago': t`Chicago`,
    'America/New_York': t`New York`,
    'America/Halifax': t`Halifax`,
    'America/Sao_Paulo': t`São Paulo`,

    // Europe & Africa
    'Europe/London': t`London`,
    'Europe/Paris': t`Paris`,
    'Europe/Helsinki': t`Helsinki`,
    'Europe/Moscow': t`Moscow`,

    // Middle East & Asia
    'Asia/Dubai': t`Dubai`,
    'Asia/Karachi': t`Karachi`,
    'Asia/Kolkata': t`Mumbai`,
    'Asia/Dhaka': t`Dhaka`,
    'Asia/Bangkok': t`Bangkok`,
    'Asia/Singapore': t`Singapore`,
    'Asia/Shanghai': t`Shanghai`,
    'Asia/Tokyo': t`Tokyo`,

    // Oceania
    'Australia/Sydney': t`Sydney`,
    'Pacific/Auckland': t`Auckland`,
  };
  const city = cities[ianaTimezone];
  if (!city) return ianaTimezone;

  try {
    // 'shortOffset' renders "GMT-7", "GMT+5:30", or a bare "GMT" for zero.
    const gmt = new Intl.DateTimeFormat(MACHINE_LOCALE, { timeZone: ianaTimezone, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value;
    if (!gmt?.startsWith('GMT')) return ianaTimezone;
    const offset = gmt.slice(3) || '+0';
    return `UTC${offset} ${city}`; // i18n-ignore: UTC offset notation; the city is already translated
  } catch {
    // Invalid date, or an engine without 'shortOffset' support.
    return ianaTimezone;
  }
}
