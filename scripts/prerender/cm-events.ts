/**
 * P1765: reads the Chiang Mai calendar's iCalendar text and returns the events the filled /cm
 * page may show. Pure: no network, no clock (the caller passes `now`).
 *
 * An event is shown only when EVERY rule below keeps it. Each rule is a separately named
 * predicate so a test can switch one off and watch the event it guards appear
 * (src/tests/p1765-cm-events.test.ts).
 */

export type RuleName =
  | 'sourceLine'
  | 'linkScheme'
  | 'linkHost'
  | 'linkUserPort'
  | 'linkQueryHash'
  | 'linkPath'
  | 'linkDate'
  | 'linkInDescription'
  | 'notCancelled'
  | 'notRecurring'
  | 'classPublic'
  | 'startValid'
  | 'endValid'
  | 'noDuration'
  | 'linesParse'
  | 'shortFields'
  | 'hasSummary'
  | 'singleValues'
  | 'inWindow'
  | 'notEnded'
  | 'titleNotEmpty';

export const ALL_RULES: RuleName[] = [
  'sourceLine', 'linkScheme', 'linkHost', 'linkUserPort', 'linkQueryHash', 'linkPath', 'linkDate',
  'linkInDescription', 'notCancelled', 'notRecurring', 'classPublic', 'startValid', 'endValid',
  'noDuration', 'linesParse', 'hasSummary', 'singleValues', 'inWindow', 'notEnded', 'titleNotEmpty', 'shortFields',
];

export interface CmEvent {
  title: string;
  startMs: number;
  /** "Sat 5 Dec, 18:00", Bangkok time; "all day" instead of a time for dated events. */
  timeLabel: string;
  place: string;
  link: string;
}

export interface ParseOptions {
  /** Rules to treat as always satisfied. Tests only. */
  disable?: RuleName[];
}

const BANGKOK_MS = 7 * 3600_000;
const DAY_MS = 24 * 3600_000;
const WINDOW_DAYS = 14;

interface Prop { name: string; params: string; value: string }
interface RawEvent { props: Prop[]; unparsed: number }

// ── lines and properties ─────────────────────────────────────────────────────

/** Joins folded lines (a line starting with a space or tab continues the one before) and splits. */
export function unfoldLines(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

export function unescapeText(s: string): string {
  return s.replace(/\\([nN,;\\])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Every field an event may carry. Anything else (a broken line fold reads as a made-up field) leaves the event out. */
const KNOWN_FIELD = /^(?:UID|DTSTAMP|DTSTART|DTEND|DURATION|CREATED|LAST-MODIFIED|SEQUENCE|STATUS|SUMMARY|TRANSP|DESCRIPTION|LOCATION|CLASS|METHOD|RRULE|RDATE|EXRULE|EXDATE|RECURRENCE-ID)$/;
const PARAMS_OK = /^(?:[A-Z0-9-]+=(?:"[^"]*"|[^";:]*)(?:;(?=.)|$))*$/i;

function parseLine(line: string): Prop | null {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) {
      const head = line.slice(0, i);
      const semi = head.indexOf(';');
      if (head.endsWith(';')) return null;
      const name = (semi === -1 ? head : head.slice(0, semi)).toUpperCase();
      return { name, params: semi === -1 ? '' : head.slice(semi + 1), value: line.slice(i + 1) };
    }
  }
  return null;
}

function isCalendarField(line: string): boolean {
  const p = parseLine(line);
  return p !== null && /^(?:PRODID|VERSION|CALSCALE|METHOD|X-[A-Z0-9-]+)$/.test(p.name) && PARAMS_OK.test(p.params);
}

function componentOf(line: string, keyword: 'BEGIN' | 'END'): string | null {
  const p = parseLine(line);
  if (!p || p.name.trim() !== keyword) return null;
  if (p.name !== keyword || p.params !== '') throw new Error(`a ${keyword} line that is not clean`);
  return p.value.toUpperCase();
}

/** Throws unless the text is exactly one VCALENDAR: first and last non-empty lines are its BEGIN
 *  and END, every component is closed by its own END in order, and an event sits directly in it. */
export function checkCalendarStructure(text: string): void {
  const lines = unfoldLines(text).filter((l) => l.trim() !== '');
  if (lines[0] !== 'BEGIN:VCALENDAR') throw new Error('the first line is not BEGIN:VCALENDAR');
  if (lines[lines.length - 1] !== 'END:VCALENDAR') throw new Error('the last line is not END:VCALENDAR');
  const stack: string[] = [];
  lines.forEach((line, i) => {
    const begin = componentOf(line, 'BEGIN');
    const end = componentOf(line, 'END');
    if (begin !== null) {
      if (begin === 'VCALENDAR' && i !== 0) throw new Error('a second VCALENDAR');
      if (begin === 'VEVENT' && (stack.length !== 1 || stack[0] !== 'VCALENDAR')) throw new Error('an event outside the calendar itself');
      stack.push(begin);
    } else if (end !== null) {
      if (stack.pop() !== end) throw new Error(`END:${end} does not close the open component`);
      if (stack.length === 0 && i !== lines.length - 1) throw new Error('text after the calendar closed');
    } else if (stack.length === 1 && !isCalendarField(line)) throw new Error('a calendar line that does not parse');
    else if (stack.length === 0) throw new Error('text outside the calendar');
  });
  if (stack.length !== 0) throw new Error(`${stack[stack.length - 1]} is never closed`);
}

/** The VEVENTs of a calendar plus the calendar-level METHOD, if any. Throws on a broken calendar. */
export function splitEvents(text: string): { events: RawEvent[]; method: string | null } {
  checkCalendarStructure(text);
  const events: RawEvent[] = [];
  let method: string | null = null;
  let current: RawEvent | null = null;
  let nested = 0;
  let outer = 0;
  for (const line of unfoldLines(text)) {
    const p = parseLine(line);
    if (!p) {
      if (current && line.trim() !== '') current.unparsed++;
      continue;
    }
    if (p.name === 'BEGIN') {
      if (current && p.value.toUpperCase() !== 'VEVENT') {
        nested++;
        if (p.value.toUpperCase() !== 'VALARM') current.unparsed++;
      }
      else if (p.value.toUpperCase() === 'VEVENT') current = { props: [], unparsed: 0 };
      else if (p.value.toUpperCase() !== 'VCALENDAR') outer++;
    } else if (p.name === 'END') {
      if (nested > 0) nested--;
      else if (p.value.toUpperCase() === 'VEVENT' && current) {
        events.push(current);
        current = null;
      } else if (outer > 0) outer--;
    } else if (current && nested === 0) {
      if (!KNOWN_FIELD.test(p.name) || !PARAMS_OK.test(p.params)) current.unparsed++;
      current.props.push(p);
    }
    else if (!current && outer === 0 && p.name === 'METHOD') method = method === 'CANCEL' ? method : p.value.trim().toUpperCase();
  }
  return { events, method };
}

const values = (ev: RawEvent, name: string): Prop[] => ev.props.filter((p) => p.name === name);
const first = (ev: RawEvent, name: string): Prop | undefined => values(ev, name)[0];

// ── dates ────────────────────────────────────────────────────────────────────

interface When { ms: number; allDay: boolean }

function validDate(y: number, mo: number, d: number): boolean {
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Strict: only UTC ("...Z"), Asia/Bangkok, or a date-only value, and a date that exists. */
function parseWhen(p: Prop | undefined, lenient = false): When | null {
  if (!p) return null;
  const params = p.params.toUpperCase().replace(/"/g, '');
  if (!lenient && !/^(?:VALUE=DATE|VALUE=DATE-TIME|TZID=[^;]+|VALUE=DATE-TIME;TZID=[^;]+|TZID=[^;]+;VALUE=DATE-TIME)?$/.test(params)) return null;
  const v = p.value.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  const dt = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  const num = (s: string | undefined) => parseInt(s ?? '', 10);
  if (dateOnly && (/(^|;)VALUE=DATE(;|$)/.test(params) && !params.includes('TZID=') || lenient)) {
    const [y, mo, d] = [num(dateOnly[1]), num(dateOnly[2]), num(dateOnly[3])];
    if (!lenient && !validDate(y, mo, d)) return null;
    return { ms: Date.UTC(y, mo - 1, d) - BANGKOK_MS, allDay: true };
  }
  if (!dt || (!lenient && /(^|;)VALUE=DATE(;|$)/.test(params))) return null;
  const [y, mo, d, h, mi, s] = [num(dt[1]), num(dt[2]), num(dt[3]), num(dt[4]), num(dt[5]), num(dt[6])];
  const utc = dt[7] === 'Z';
  const bangkok = /(^|;)TZID=ASIA\/BANGKOK(;|$)/.test(params);
  if (!lenient && (!validDate(y, mo, d) || h > 23 || mi > 59 || s > 59 || (!utc && !bangkok) || (utc && params.includes('TZID=')))) return null;
  const base = Date.UTC(y, mo - 1, d, h, mi, s);
  return { ms: utc ? base : base - BANGKOK_MS, allDay: false };
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function timeLabel(startMs: number, allDay: boolean): string {
  const d = new Date(startMs + BANGKOK_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}, ${allDay ? 'all day' : `${hh}:${mm}`}`;
}

// ── text ─────────────────────────────────────────────────────────────────────

/** Control characters and the invisible direction marks that can reorder or hide text. */
const INVISIBLE_RANGES: Array<[number, number]> = [
  [0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200c], [0x200e, 0x200f], [0x202a, 0x202e],
  [0x2060, 0x2064], [0x2066, 0x2069], [0x061c, 0x061c], [0xfeff, 0xfeff],
];

function stripInvisible(s: string): string {
  return Array.from(s)
    .filter((ch) => {
      const c = ch.codePointAt(0) as number;
      return !INVISIBLE_RANGES.some(([lo, hi]) => c >= lo && c <= hi);
    })
    .join('');
}

const CLOCK = /((?<![\p{N}:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\p{N}:]))/gu;
const DIGIT_RUN = /(?<!\p{N})\+?\(?\p{Nd}(?:[^\p{L}\p{N}]*\p{Nd}){7,}(?!\p{N})/gu;
const NOT_WORD = '(?<![\\p{L}\\p{M}\\p{N}])';
const LABEL = '[\\p{L}\\p{M}\\p{N}-]';
/** Removed in this order; each pattern takes out the whole token it starts in. */
const REMOVALS: RegExp[] = [
  /\S+@\S+/gu,
  // Any scheme:// link, then the schemes that carry no slashes.
  /(?<![\p{L}\p{N}])[a-z][a-z0-9+.-]*:\/\/\S*/giu,
  /(?<![\p{L}\p{N}])(?:sms|smsto|tel|mailto|whatsapp|line|tg|geo|skype|javascript|data|ftp|file|callto|facetime|viber|signal):\S*/giu,
  // localhost, IPv4 addresses and host:port/path, with whatever follows.
  /(?<![\p{L}\p{N}])localhost(?::\d{1,5})?\S*/giu,
  /(?<![\p{L}\p{N}.])\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?(?:[/?#]\S*)?/gu,
  // A dotted word whose last part is letters: a domain, in any script. The rule is deliberately
  // greedy (it also takes "Dr.Mark"): leaving a link out matters more than keeping a word.
  new RegExp(`${NOT_WORD}(?:${LABEL}+\\.)+\\p{L}[\\p{L}\\p{M}]+(?::\\d{1,5})?(?:[/?#]\\S*)?`, 'gu'),
  // A single-word host with a port and a path.
  new RegExp(`${NOT_WORD}[\\p{L}][\\p{L}\\p{N}-]*:\\d{2,5}\\/\\S*`, 'gu'),
  // A phone number: 8 or more digits, with spaces, dashes, dots, brackets and a leading plus.
  /(?<!\p{N})\+?\(?\p{Nd}(?:[^\p{L}\p{N}:]*\p{Nd}){7,}(?!\p{N})/gu,
  // Query remnants and bare paths.
  /\S*[?&#][\w.%-]+=\S*/gu,
  /(?<=^|\s)\/\S+/gu,
];

/** Title or place text with links, e-mail addresses, phone numbers and invisible characters taken out. */
export function cleanText(s: string): string {
  // Browsers read these as the dot in a web address.
  let text = stripInvisible(s.normalize('NFKC').replace(/\s+/g, ' '))
    // Only a joiner or a variation mark right after an emoji stays.
    .replace(/(?:(?<!\p{Extended_Pictographic}\ufe0f?|\p{Emoji_Modifier})|(?!\u200d|\ufe0f))\p{Default_Ignorable_Code_Point}/gu, '')
    .replace(/[。．。]/g, '.');
  // IPv6 addresses, one word at a time.
  text = text.split(' ').filter((w) => !/::|\[[\da-f:.]+\]|(?:[\da-f]{1,4}:){4}/i.test(w)).join(' ');
  for (const re of REMOVALS) text = text.replace(re, ' ');
  // Last, so it cannot cut a link or e-mail in half: any other run of 8 digits is a phone number,
  // unless it is times plus at most two digits (a room number).
  text = text.replace(DIGIT_RUN, (run) => ((run.replace(CLOCK, ' ').match(/\p{Nd}/gu) ?? []).length <= 2 ? run : ' '));
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—|:,;·]+|[\s\-–—|:,;·]+$/g, '');
}

// ── the todo.today link and source line ─────────────────────────────────────

/** Each check on a candidate link is its own predicate, so a test can switch one off. */
type LinkCheck = (raw: string) => boolean;

function authorityOf(raw: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(raw)?.[1] ?? '';
}

function hostOf(raw: string): string {
  const authority = authorityOf(raw);
  const afterUser = authority.slice(authority.lastIndexOf('@') + 1);
  return afterUser.replace(/:\d*$/, '').toLowerCase();
}

function pathOf(raw: string): string {
  const rest = raw.slice(raw.indexOf('://') + 3);
  const slash = rest.search(/[/?#]/);
  return slash === -1 ? '' : rest.slice(slash).split(/[?#]/)[0];
}

const PATH_SHAPE = /^\/chiang-mai\/\d{4}\/\d{2}\/\d{2}\/[A-Za-z0-9%_-]+$/;

const LINK_CHECKS: Record<string, LinkCheck> = {
  linkScheme: (raw) => /^https:\/\//i.test(raw),
  linkHost: (raw) => ['todo.today', 'www.todo.today'].includes(hostOf(raw)),
  linkUserPort: (raw) => !/[@:\\]/.test(authorityOf(raw)),
  linkQueryHash: (raw) => !/[?#]/.test(raw),
  linkPath: (raw) => {
    const p = pathOf(raw);
    return PATH_SHAPE.test(p) && !/%(?![0-9A-F]{2})|%2[EF]|%5C/i.test(p) && !raw.includes('\\');
  },
  linkDate: (raw) => {
    const m = /\/(\d{4})\/(\d{2})\/(\d{2})\//.exec(pathOf(raw));
    return m === null || validDate(Number(m[1]), Number(m[2]), Number(m[3]));
  },
};

function passesLinkChecks(raw: string, off: ReadonlySet<RuleName>): boolean {
  return Object.entries(LINK_CHECKS).every(([name, check]) => off.has(name as RuleName) || check(raw));
}

/** True when `raw` is a public Todo.Today page for Chiang Mai: https, that host only, no user
 *  name, port, query or fragment, path /chiang-mai/YYYY/MM/DD/<name>, a date that exists. */
export function isTodoTodayLink(raw: string): boolean {
  return passesLinkChecks(raw, new Set());
}

function linksIn(text: string): string[] {
  return (text.replace(/\p{Default_Ignorable_Code_Point}/gu, ' ').match(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi) ?? []).map((l) => l.replace(/[.,;:!?)\]]+$/, ''));
}

const SOURCE_OK = /^(?:📰\s*)?Source: Todo\.Today$/;
/** A line that labels a source, whatever comes before it. */
const SOURCE_NAMED = /(?<!\bre)sourc(?:e|ing)|\bresources?\s*(?:[:：\p{Pd}]|from\b|by\b)|originally|(?<![\p{L}\p{N}])(?:via|from)\s*[^\p{L}\p{N}]*[:：]/iu;
/** A listed platform named anywhere leaves the event out: it may have come from a private place there.
 *  This drops some good events ("the front line"); hiding one is safer than publishing a private one. */
const PLATFORM = /face[\s-]?book|what[’']?s[\s-]?app|telegram|instagram|meet[\s-]?up|eventbrite|ticketmelon|playtomic|couchsurfing|discord|twitter|wechat|viber|messenger|snapchat|tiktok|google[\s-]?calendar|(?<![A-Za-z])(?:fb|line|signal|luma|sola)(?![A-Za-z])|(?<![A-Za-z])(?:wa\.me|t\.me|lu\.ma)|(?<![A-Za-z])(?:via|from)[^\p{L}\p{N}]+(?:x|google)(?![A-Za-z\d])/iu;

/** The text as a reader sees it, for matching only: wide letters made plain, invisible characters gone. */
const readable = (s: string) => stripInvisible(s.normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '').replace(/\s+/g, ' ')).trim();

function sourceLineOk(description: string, title: string, place: string, link: string | null): boolean {
  const raw = description.split('\n');
  const named = raw.map(readable).filter((l) => SOURCE_NAMED.test(l));
  // Only the event's own link is exempt, and only where the address ends there.
  const own = link !== null && /^https:\/\/(?:www\.)?todo\.today\//i.test(link)
    ? new RegExp(`(?<![\\w/])${link.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w%/?#&=@~+-]|[.,;:]\\w)`, 'g') : null;
  const others = raw.map((l) => (own ? readable(l).replace(own, ' ') : l));
  const all = [...others, title, place].map(readable).join('\n');
  return named.length > 0 && named.every((l) => SOURCE_OK.test(l)) && !PLATFORM.test(all);
}

// ── one event ────────────────────────────────────────────────────────────────

interface Facts {
  title: string;
  titleRaw: string | undefined;
  place: string;
  description: string;
  start: When | null;
  end: When | null;
  endBad: boolean;
  link: string | null;
  single: boolean;
}

/** Longer titles and places are not ours to publish, and cleaning them is slow. */
const MAX_FIELD = 500;
const SINGLE = ['SUMMARY', 'DESCRIPTION', 'LOCATION', 'DTSTART', 'DTEND', 'STATUS', 'METHOD', 'CLASS'];

function gather(ev: RawEvent, off: ReadonlySet<RuleName>): Facts {
  const get = (n: string) => first(ev, n)?.value;
  const description = unescapeText(get('DESCRIPTION') ?? '');
  const strictStart = parseWhen(first(ev, 'DTSTART'));
  const start = strictStart ?? (off.has('startValid') ? parseWhen(first(ev, 'DTSTART'), true) : null);
  const endP = parseWhen(first(ev, 'DTEND'));
  const endGood = endP !== null && start !== null && endP.allDay === start.allDay && (endP.ms > start.ms || (!start.allDay && endP.ms === start.ms));
  const titleRaw = get('SUMMARY') === undefined ? undefined : unescapeText(get('SUMMARY') as string);
  const place = unescapeText(get('LOCATION') ?? '');
  // Where a link may come from: the description alone, unless that rule is off (tests).
  const pool = off.has('linkInDescription') ? [description, place, titleRaw ?? ''] : [description];
  return {
    titleRaw,
    title: cleanText((titleRaw ?? 'Untitled event').slice(0, MAX_FIELD)),
    place: cleanText(place.slice(0, MAX_FIELD)),
    description,
    start,
    end: endGood ? endP : null,
    endBad: first(ev, 'DTEND') !== undefined && !endGood && strictStart !== null,
    link: pool.flatMap(linksIn).find((l) => passesLinkChecks(l, off)) ?? null,
    single: !SINGLE.some((n) => values(ev, n).length > 1),
  };
}

interface Ctx { nowMs: number; todayMs: number; windowEnd: number; method: string | null }

const hasProp = (ev: RawEvent, ...names: string[]) => names.some((n) => first(ev, n));

const RULES: Record<RuleName, (ev: RawEvent, f: Facts, c: Ctx) => boolean> = {
  sourceLine: (ev, f) => sourceLineOk(f.description, f.titleRaw ?? '', unescapeText(first(ev, 'LOCATION')?.value ?? ''), f.link),
  // The link rules share one outcome: an event needs a link that passed every enabled check.
  linkScheme: () => true,
  linkHost: () => true,
  linkUserPort: () => true,
  linkQueryHash: () => true,
  linkPath: () => true,
  linkDate: () => true,
  linkInDescription: () => true,
  notCancelled: (ev, _f, c) => ['CONFIRMED', undefined].includes(first(ev, 'STATUS')?.value.trim().toUpperCase()) && first(ev, 'METHOD')?.value.trim().toUpperCase() !== 'CANCEL' && c.method !== 'CANCEL',
  notRecurring: (ev) => !hasProp(ev, 'RRULE', 'RDATE', 'RECURRENCE-ID', 'EXRULE', 'EXDATE'),
  classPublic: (ev) => values(ev, 'CLASS').every((p) => p.value.trim().toUpperCase() === 'PUBLIC'),
  startValid: (ev, f) => parseWhen(first(ev, 'DTSTART')) !== null && f.start !== null,
  endValid: (_e, f) => !f.endBad,
  noDuration: (ev) => !hasProp(ev, 'DURATION'),
  linesParse: (ev) => ev.unparsed === 0,
  hasSummary: (_e, f) => f.titleRaw !== undefined && f.titleRaw.trim() !== '',
  singleValues: (_e, f) => f.single,
  inWindow: (_e, f, c) => f.start !== null && f.start.ms >= c.todayMs && f.start.ms < c.windowEnd,
  notEnded: (_e, f, c) => {
    if (f.start === null) return false;
    const endMs = f.end?.ms ?? (f.start.allDay ? f.start.ms + DAY_MS : f.start.ms);
    return endMs >= c.nowMs;
  },
  titleNotEmpty: (_e, f) => f.title !== '',
  shortFields: (ev) => ['SUMMARY', 'LOCATION'].every((n) => (first(ev, n)?.value.length ?? 0) <= MAX_FIELD),
};

/** The events a visitor may see, soonest first. Throws when `ics` is not one well-formed calendar. */
export function parseCmEvents(ics: string, nowMs: number, options: ParseOptions = {}): CmEvent[] {
  const off = new Set(options.disable ?? []);
  const { events, method } = splitEvents(ics);
  const todayMs = Math.floor((nowMs + BANGKOK_MS) / DAY_MS) * DAY_MS - BANGKOK_MS;
  const ctx: Ctx = { nowMs, todayMs, windowEnd: todayMs + WINDOW_DAYS * DAY_MS, method };
  const out: CmEvent[] = [];
  for (const ev of events) {
    const f = gather(ev, off);
    // The link rules are enforced inside gather (an event with no passing link has link === null);
    // switching all of them off still needs a link of any kind to show one.
    const keep = ALL_RULES.every((r) => off.has(r) || RULES[r](ev, f, ctx)) && f.link !== null;
    if (!keep || f.start === null) continue;
    out.push({ title: f.title, startMs: f.start.ms, timeLabel: timeLabel(f.start.ms, f.start.allDay), place: f.place, link: f.link ?? '' });
  }
  return out.sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title));
}
