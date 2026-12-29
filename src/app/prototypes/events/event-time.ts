/**
 * @file event-time.ts
 * @description P1968: the event form's date and time are a clock reading in the event's own timezone. These two functions
 * turn such a reading into a moment and back. `new Date('2026-12-30T15:00:00')` must not be used for that: JavaScript
 * reads it in the browser's timezone, whatever timezone the host chose.
 */
import { MACHINE_LOCALE } from '@/i18n/format';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const two = (n: number) => String(n).padStart(2, '0');

type ClockParts = Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;

const clocks = new Map<string, Intl.DateTimeFormat>(); // one per timezone: building one is slow, reading it is not

function partsIn(at: number, timezone: string): ClockParts {
  let clock = clocks.get(timezone);
  if (!clock) {
    const clockOf = (timeZone: string) => new Intl.DateTimeFormat(MACHINE_LOCALE, {
      timeZone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    try {
      clock = clockOf(timezone);
    } catch {
      clock = clockOf('UTC'); // a name this browser does not know ('Etc/Unknown'): the form must still open, to pick another
    }
    clocks.set(timezone, clock);
  }
  return Object.fromEntries(clock.formatToParts(at).map((p) => [p.type, Number(p.value)])) as ClockParts;
}

/** How far the timezone's clock is ahead of UTC at that moment, in ms. */
function offsetAt(at: number, timezone: string): number {
  const p = partsIn(at, timezone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

/** The date (YYYY-MM-DD) and time (HH:MM) a clock in `timezone` shows at that moment. */
export function clockIn(at: string | number | Date, timezone: string): { date: string; time: string } {
  const p = partsIn(new Date(at).getTime(), timezone);
  return { date: `${String(p.year).padStart(4, '0')}-${two(p.month)}-${two(p.day)}`, time: `${two(p.hour)}:${two(p.minute)}` };
}

/**
 * The moment a clock in `timezone` shows this date and time. A time that daylight saving skips moves forward by the skipped
 * part; one that happens twice is the first of the two. NaN date when the input is not a date and time.
 */
export function momentAt(date: string, time: string, timezone: string): Date {
  // Checked first: Date.parse reads some half-empty input ('T:00Z') as a date.
  const asUtc = /^\d{4,}-\d\d-\d\d$/.test(date) && /^\d\d:\d\d$/.test(time) ? Date.parse(`${date}T${time}:00Z`) : NaN;
  if (Number.isNaN(asUtc)) return new Date(NaN);
  const before = offsetAt(asUtc - DAY, timezone);
  const after = offsetAt(asUtc + DAY, timezone);
  // The offsets on either side of a clock change; the earlier reading first. Neither fits only when the time was skipped.
  const at = [asUtc - Math.max(before, after), asUtc - Math.min(before, after)].find((m) => m + offsetAt(m, timezone) === asUtc);
  return new Date(at ?? asUtc - before);
}

/** "(UTC+01:00) Berlin", like the form's own list: the offset outside daylight saving time. */
export function timezoneLabel(timezone: string): string {
  const year = new Date().getUTCFullYear();
  const minutes = Math.min(offsetAt(Date.UTC(year, 0, 1), timezone), offsetAt(Date.UTC(year, 6, 1), timezone)) / MINUTE;
  const size = Math.abs(minutes);
  const city = (timezone.split('/').pop() ?? timezone).replace(/_/g, ' ');
  return `(UTC${minutes < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}) ${city}`;
}
