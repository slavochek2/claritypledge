/**
 * P1765: which calendar events the filled /cm page may show. Every exclusion in Done-When is a
 * case here, and each one is also run with its own rule switched off: the bad event must then
 * appear, which proves the test binds to that rule and not to something else.
 */
import { describe, it, expect } from 'vitest';
import { ALL_RULES, cleanText, isTodoTodayLink, parseCmEvents, type RuleName } from '../../scripts/prerender/cm-events';

// The user-name separator in a link, kept apart so these links do not read as e-mail addresses.
const AT = '@';
// Made-up phone numbers, built from parts so the file holds none.
const PHONE_SPACED = ['+66', '81', '234', '5678'].join(' ');
const PHONE_PLUS = PHONE_SPACED.replace(/ /g, '');
const PHONE_LOCAL = `0${PHONE_PLUS.slice(3)}`;

const NOW = Date.UTC(2026, 11, 3, 5, 0, 0); // Thu 3 Dec 2026, 12:00 Bangkok
const LINK = 'https://todo.today/chiang-mai/2026/12/05/some-event';
const GOOD_DESC = `Hello\\n📰 Source: Todo.Today\\n${LINK}`;

interface Spec {
  summary?: string | null;
  start?: string | null;
  description?: string | null;
  location?: string;
  extra?: string[];
}

function event(s: Spec = {}): string[] {
  const lines = ['UID:x'];
  if (s.start !== null) lines.push(s.start ?? 'DTSTART:20261205T110000Z');
  if (s.summary !== null) lines.push(`SUMMARY:${s.summary ?? 'Good event'}`);
  if (s.description !== null) lines.push(`DESCRIPTION:${s.description ?? GOOD_DESC}`);
  if (s.location !== undefined) lines.push(`LOCATION:${s.location}`);
  return [...lines, ...(s.extra ?? [])];
}

function calendar(...events: string[][]): string {
  const body = events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', ...body, 'END:VCALENDAR'].join('\r\n');
}

const run = (s: Spec, disable: RuleName[] = [], now = NOW) => parseCmEvents(calendar(event(s)), now, { disable });

const desc = (...lines: string[]) => lines.join('\\n');
const SRC = '📰 Source: Todo.Today';

// [what is wrong, the event, the rules that each reject it]. With several rules listed the event
// is rejected by each of them independently: it appears only when ALL are off, and stays out while
// any one of them is still on.
type Bad = [string, Spec, RuleName[]];
const BAD: Bad[] = [
  ['no link', { description: desc('Hi', SRC) }, []],
  ['a chat invite', { description: desc(SRC, 'https://chat.whatsapp.com/AbCdEf123') }, ['sourceLine', 'linkHost', 'linkPath']],
  ['http:// instead of https://', { description: desc(SRC, 'http://todo.today/chiang-mai/2026/12/05/some-event') }, ['linkScheme']],
  ['an ftp:// link to the right host', { description: desc(SRC, 'ftp://todo.today/chiang-mai/2026/12/05/some-event') }, ['linkScheme']],
  ['a javascript: link', { description: desc(SRC, 'javascript:alert(1)') }, []],
  ['todo.today.evil.com', { description: desc(SRC, 'https://todo.today.evil.com/chiang-mai/2026/12/05/some-event') }, ['linkHost']],
  ['a user name in front of the host', { description: desc(SRC, 'https://todo.today' + AT + 'evil.com/chiang-mai/2026/12/05/some-event') }, ['linkHost', 'linkUserPort']],
  ['a user name that is the evil host', { description: desc(SRC, 'https://evil.com' + AT + 'todo.today/chiang-mai/2026/12/05/some-event') }, ['linkUserPort']],
  ['a port', { description: desc(SRC, 'https://todo.today:8443/chiang-mai/2026/12/05/some-event') }, ['linkUserPort']],
  ['the bare todo.today page', { description: desc(SRC, 'https://todo.today/') }, ['linkPath']],
  ['a short link', { description: desc(SRC, 'https://bit.ly/x1y2') }, ['linkHost', 'linkPath']],
  ['a query string', { description: desc(SRC, `${LINK}?ref=x`) }, ['linkQueryHash']],
  ['a fragment', { description: desc(SRC, `${LINK}#top`) }, ['linkQueryHash']],
  ['a path of the wrong shape', { description: desc(SRC, 'https://todo.today/chiang-mai/2026/12/05/a/b') }, ['linkPath']],
  ['a backslash in the link', { description: desc(SRC, 'https://todo.today/chiang-mai/2026/12/05/a\\\\b') }, ['linkPath']],
  ['a date that does not exist (month 13)', { description: desc(SRC, 'https://todo.today/chiang-mai/2026/13/05/some-event') }, ['linkDate']],
  ['a date that does not exist (30 Feb)', { description: desc(SRC, 'https://todo.today/chiang-mai/2026/02/30/some-event') }, ['linkDate']],
  ['a link only in the place text', { description: desc('Hi', SRC), location: LINK }, ['linkInDescription']],
  ['a link only in the title', { description: desc('Hi', SRC), summary: `Party ${LINK}` }, ['linkInDescription']],
  ['another source named on a line', { description: desc(SRC, 'Source: Facebook', LINK) }, ['sourceLine']],
  ['no source line at all', { description: desc('Hi', LINK) }, ['sourceLine']],
  ['a source line with extra words', { description: desc('Source: Todo.Today and friends', LINK) }, ['sourceLine']],
  ['"Source - Facebook"', { description: desc(SRC, 'Source - Facebook', LINK) }, ['sourceLine']],
  ['"Originally from Facebook"', { description: desc(SRC, 'Originally from Facebook', LINK) }, ['sourceLine']],
  ['a length that makes no sense', { extra: ['DURATION:garbage'] }, ['noDuration']],
  ['a timed start with a date-only end', { extra: ['DTEND;VALUE=DATE:20261206'] }, ['endValid']],
  ['a date-only start marked DATE-TIME', { start: 'DTSTART;VALUE=DATE-TIME:20261205' }, ['startValid']],
  ['a broken fold that reads as a field', { extra: ['Original source: Private Group'] }, ['linesParse']],
  ['a broken fold that is a link', { extra: ['https://chat.whatsapp.com/x'] }, ['linesParse']],
  ['a field name with a space', { extra: ['CLASS :PRIVATE'] }, ['linesParse']],
  ['a dot segment as the link name', { description: desc(SRC, 'https://todo.today/chiang-mai/2026/12/05/%2e%2e') }, ['linkPath']],
  ['Thai text stuck to "Source:"', { description: desc(SRC, 'ที่มาSource: Facebook', LINK) }, ['sourceLine']],
  ['an underscore before "Source"', { description: desc(SRC, '_Source_: Facebook', LINK) }, ['sourceLine']],
  ['"Via: Telegram"', { description: desc(SRC, 'Via: Telegram', LINK) }, ['sourceLine']],
  ['"From: Facebook"', { description: desc(SRC, '- From: Facebook', LINK) }, ['sourceLine']],
  ['a timestamp marked as text', { start: 'DTSTART;VALUE=TEXT:20261205T110000Z' }, ['startValid']],
  ['two time zones', { start: 'DTSTART;TZID=Asia/Bangkok;TZID=America/New_York:20261205T110000' }, ['startValid']],
  ['a title far too long', { summary: 'word '.repeat(9000) }, ['shortFields']],
  ['an empty parameter', { extra: ['CLASS;:PUBLIC'] }, ['linesParse']],
  ['an unknown part inside the event', { extra: ['BEGIN:BOGUS', 'END:BOGUS'] }, ['linesParse']],
  ['a timestamp marked as a date', { start: 'DTSTART;VALUE=DATE:20261205T110000Z' }, ['startValid']],
  ['an event with an excluded date', { extra: ['EXDATE:20261205T110000Z'] }, ['notRecurring']],
  ['from LINE, no colon', { description: desc(SRC, 'From LINE', LINK) }, ['sourceLine']],
  ['via Luma, no colon', { description: desc(SRC, 'Via Luma', LINK) }, ['sourceLine']],
  ['an app after other words', { description: desc(SRC, 'Join us on Signal', LINK) }, ['sourceLine']],
  ['a lowercase app', { description: desc(SRC, 'Find us on Line', LINK) }, ['sourceLine']],
  ['a private group', { description: desc(SRC, 'From a private Facebook group', LINK) }, ['sourceLine']],
  ['an underscore before via', { description: desc(SRC, '_via Facebook_', LINK) }, ['sourceLine']],
  ['a platform address', { description: desc(SRC, 'Shared via www.facebook.com', LINK) }, ['sourceLine']],
  ['a calendar app', { description: desc(SRC, 'via Google Calendar', LINK) }, ['sourceLine']],
  ['an invisible mark inside a platform name', { description: desc(SRC, 'Via Face\u200bbook', LINK) }, ['sourceLine']],
  ['another Todo.Today link naming a platform', { description: desc(SRC, LINK, 'https://todo.today/chiang-mai/2026/12/05/facebook') }, ['sourceLine']],
  ['a "from:" label inside a line', { description: desc(SRC, LINK, 'Brought from: a friend') }, ['sourceLine']],
  ['a spaced app name', { description: desc(SRC, LINK, 'Whats App') }, ['sourceLine']],
  ['"EventSource:"', { description: desc(SRC, LINK, 'EventSource: private') }, ['sourceLine']],
  ['"Crowdsourced from"', { description: desc(SRC, LINK, 'Crowdsourced from friends') }, ['sourceLine']],
  ['"Sourcing:"', { description: desc(SRC, LINK, 'Sourcing: private') }, ['sourceLine']],
  ['"Resource:"', { description: desc(SRC, LINK, 'Resource: private') }, ['sourceLine']],
  ['"Source" in wide letters', { description: desc(SRC, LINK, 'Ｓｏｕｒｃｅ: private') }, ['sourceLine']],
  ['a soft hyphen inside "Source"', { description: desc(SRC, LINK, 'So\u00adurce: private') }, ['sourceLine']],
  ['a joiner inside "Source"', { description: desc(SRC, LINK, 'So\u200durce: private') }, ['sourceLine']],
  ['a soft hyphen inside an app name', { description: desc(SRC, LINK, 'Face\u00adbook') }, ['sourceLine']],
  ['Thai text touching LINE', { description: desc(SRC, LINK, 'กลุ่มLINEของเรา') }, ['sourceLine']],
  ['"via Google"', { description: desc(SRC, LINK, 'via Google') }, ['sourceLine']],
  ['"from X"', { description: desc(SRC, LINK, 'from X') }, ['sourceLine']],
  ['an unknown status', { extra: ['STATUS:NOT-A-STATUS'] }, ['notCancelled']],
  ['"Original source:" on another line', { description: desc(SRC, 'Original source: Facebook', LINK) }, ['sourceLine']],
  ['a bulleted source line', { description: desc('- Source: Todo.Today', LINK) }, ['sourceLine']],
  ['a source line with another emoji', { description: desc('🔥 Source: Todo.Today', LINK) }, ['sourceLine']],
  ['a source line with a space before the colon', { description: desc('Source : Todo.Today', LINK) }, ['sourceLine']],
  ['a source line with a full-width colon', { description: desc(SRC, 'Source： Facebook', LINK) }, ['sourceLine']],
  ['"sources:" inside a sentence', { description: desc(SRC, 'My sources: Bob and Carol', LINK) }, ['sourceLine']],
  ['a cancelled event', { extra: ['STATUS:CANCELLED'] }, ['notCancelled']],
  ['a repeating event (RRULE)', { extra: ['RRULE:FREQ=WEEKLY'] }, ['notRecurring']],
  ['a repeating event (RDATE)', { extra: ['RDATE:20261212T110000Z'] }, ['notRecurring']],
  ['one instance of a repeating event', { extra: ['RECURRENCE-ID:20261205T110000Z'] }, ['notRecurring']],
  ['CLASS:PRIVATE', { extra: ['CLASS:PRIVATE'] }, ['classPublic']],
  ['CLASS:CONFIDENTIAL', { extra: ['CLASS:CONFIDENTIAL'] }, ['classPublic']],
  ['an unknown CLASS value', { extra: ['CLASS:x-friends'] }, ['classPublic']],
  ['an empty CLASS value', { extra: ['CLASS:'] }, ['classPublic']],
  ['a start with no time zone', { start: 'DTSTART:20261205T120000' }, ['startValid']],
  ['a start in another time zone', { start: 'DTSTART;TZID=America/New_York:20261205T120000' }, ['startValid']],
  ['a start with 60 seconds', { start: 'DTSTART:20261205T110060Z' }, ['startValid']],
  ['an end that is not a date', { extra: ['DTEND:garbage'] }, ['endValid']],
  ['an end before the start', { extra: ['DTEND:20261205T100000Z'] }, ['endValid']],
  ['an end with 60 seconds', { extra: ['DTEND:20261205T120060Z'] }, ['endValid']],
  ['DTEND and DURATION together', { extra: ['DTEND:20261205T120000Z', 'DURATION:PT1H'] }, ['noDuration']],
  ['a line inside the event that does not parse', { extra: ['this line has no colon'] }, ['linesParse']],
  ['no summary', { summary: null }, ['hasSummary']],
  ['two summaries', { extra: ['SUMMARY:Second'] }, ['singleValues']],
  ['two descriptions', { extra: [`DESCRIPTION:${GOOD_DESC}`] }, ['singleValues']],
  ['two CLASS lines', { extra: ['CLASS:PUBLIC', 'CLASS:PUBLIC'] }, ['singleValues']],
  ['more than 14 days away', { start: 'DTSTART:20261220T110000Z' }, ['inWindow']],
  ['started yesterday and still running', { start: 'DTSTART:20261202T160000Z', extra: ['DTEND:20261204T110000Z'] }, ['inWindow']],
  ['an all-day event of yesterday with no end', { start: 'DTSTART;VALUE=DATE:20261202' }, ['inWindow', 'notEnded']],
  ['already ended today', { start: 'DTSTART:20261203T010000Z', extra: ['DTEND:20261203T020000Z'] }, ['notEnded']],
  ['a timed event today with no end, already started', { start: 'DTSTART:20261203T040000Z' }, ['notEnded']],
  ['a title that is only a link', { summary: 'https://evil.example/path' }, ['titleNotEmpty']],
];

describe('which events are shown', () => {
  it('shows a good event with title, time, place and link only', () => {
    const [e, ...rest] = run({ summary: 'Good event', location: 'Cafe Nimman', description: desc('Secret text', SRC, LINK) });
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ title: 'Good event', timeLabel: 'Sat 5 Dec, 18:00', place: 'Cafe Nimman', link: LINK });
    expect(JSON.stringify(e)).not.toContain('Secret text');
  });

  it('keeps an event whose text says "from 100 x 2"', () => {
    expect(run({ description: desc(SRC, 'Tickets from 100 x 2 THB', 'Open from 18:00 (2 x 30m)', 'Bring your own resources', 'Online class', LINK) })).toHaveLength(1);
  });

  it('keeps a listing whose own Todo.Today link holds a platform word', () => {
    expect(run({ description: desc(SRC, 'https://todo.today/chiang-mai/2026/12/05/language-meetup') })).toHaveLength(1);
    expect(run({ description: desc(SRC, 'https://todo.today/chiang-mai/2026/12/05/my_meetup') })).toHaveLength(1);
    expect(run({ description: desc(SRC, '(https://todo.today/chiang-mai/2026/12/05/language-meetup).') })).toHaveLength(1);
    const own = 'https://todo.today/chiang-mai/2026/12/05/language-meetup';
    for (const text of [`<a href="${own}">More</a>`, `[More](${own})`, `${own}\u200b`, `\u200b${own}`]) {
      expect(run({ description: desc(SRC, text) }), text).toHaveLength(1);
    }
    expect(run({ description: desc(SRC, own.replace('https://todo.today', 'HTTPS://Todo.Today'), own) })).toHaveLength(1);
    expect(run({ description: desc(SRC, `${own}\u200b?private=1`) })).toHaveLength(0);
    for (const tail of ['/facebook', '?x=facebook', '.facebook']) {
      expect(run({ description: desc(SRC, own, own + tail) }), tail).toHaveLength(0);
    }
  });

  for (const [name, spec, rules] of BAD) {
    it(`leaves out ${name}`, () => {
      expect(run(spec)).toEqual([]);
    });
    if (rules.length === 0) continue;
    it(`${name}: appears when exactly "${rules.join('" and "')}" ${rules.length > 1 ? 'are' : 'is'} switched off`, () => {
      expect(run(spec, rules).length).toBe(1);
    });
    if (rules.length > 1) {
      it(`${name}: stays out while any one of "${rules.join('", "')}" is still on`, () => {
        for (const keep of rules) expect(run(spec, rules.filter((r) => r !== keep))).toEqual([]);
      });
    }
  }

  it('every rule has a case that needs it', () => {
    const covered = new Set(BAD.flatMap(([, , rules]) => rules));
    expect(ALL_RULES.filter((r) => !covered.has(r))).toEqual([]);
  });

  it('CLASS:PUBLIC is shown, whatever TRANSP says', () => {
    expect(run({ extra: ['CLASS:PUBLIC', 'TRANSP:TRANSPARENT'] })).toHaveLength(1);
    expect(run({ extra: ['class:public', 'TRANSP:OPAQUE'] })).toHaveLength(1);
    expect(run({ extra: ['TRANSP:TRANSPARENT'] })).toHaveLength(1);
  });

  it('an all-day event today with no end counts as today, and a second or an equal end is fine', () => {
    const [e] = run({ start: 'DTSTART;VALUE=DATE:20261203' });
    expect(e.timeLabel).toBe('Thu 3 Dec, all day');
    expect(run({ start: 'DTSTART:20261205T110059Z' })).toHaveLength(1);
    expect(run({ extra: ['DTEND:20261205T110000Z'] })).toHaveLength(1);
  });

  it('a start date that does not exist is out, and appears only with startValid off', () => {
    const now = Date.UTC(2027, 1, 20, 5, 0, 0);
    const spec = { start: 'DTSTART:20270230T110000Z', description: desc(SRC, 'https://todo.today/chiang-mai/2027/02/28/x') };
    expect(run(spec, [], now)).toEqual([]);
    expect(run(spec, ['startValid'], now).length).toBe(1);
  });

  it('accepts the plain "Source: Todo.Today" line, www.todo.today and a date-only start', () => {
    const www = 'https://www.todo.today/chiang-mai/2026/12/05/a-b';
    const [e] = run({ description: desc('Source: Todo.Today', www), start: 'DTSTART;VALUE=DATE:20261205' });
    expect(e.link).toBe(www);
    expect(e.timeLabel).toBe('Sat 5 Dec, all day');
  });

  it('accepts a Bangkok local start and a percent-encoded Thai slug', () => {
    const thai = 'https://todo.today/chiang-mai/2026/12/05/%E0%B8%87%E0%B8%B2%E0%B8%99';
    const [e] = run({ start: 'DTSTART;TZID=Asia/Bangkok:20261205T190000', description: desc(SRC, thai) });
    expect(e.timeLabel).toBe('Sat 5 Dec, 19:00');
    expect(e.link).toBe(thai);
  });

  it('emits only the first qualifying link', () => {
    const second = 'https://todo.today/chiang-mai/2026/12/06/other';
    const [e] = run({ description: desc(SRC, 'https://evil.example/x', LINK, second) });
    expect(e.link).toBe(LINK);
  });

  it('a link folded across lines stays whole', () => {
    const folded = `DESCRIPTION:Hi\\n${SRC}\\nhttps://todo.today/chiang-mai/2026/12/\r\n 05/some-\r\n\tevent`;
    const [e] = parseCmEvents(calendar(['UID:x', 'DTSTART:20261205T110000Z', 'SUMMARY:Folded', folded]), NOW);
    expect(e.link).toBe(LINK);
  });

  it('LF-only calendars parse too', () => {
    const text = calendar(event()).replace(/\r\n/g, '\n');
    expect(parseCmEvents(text, NOW)).toHaveLength(1);
  });

  it('unescapes \\n \\, \\; and \\\\ in text', () => {
    const [e] = run({ summary: 'A\\, B\\; C \\\\ D', location: 'Hall\\, Floor 2' });
    expect(e.title).toBe('A, B; C \\ D');
    expect(e.place).toBe('Hall, Floor 2');
  });

  it('properties inside a nested component (an alarm) do not count', () => {
    const e = [...event(), 'BEGIN:VALARM', 'DESCRIPTION:ring', 'SUMMARY:ring', 'END:VALARM'];
    expect(parseCmEvents(calendar(e), NOW)).toHaveLength(1);
  });

  it('a calendar-level METHOD:CANCEL leaves everything out', () => {
    const text = calendar(event()).replace('VERSION:2.0', 'VERSION:2.0\r\nMETHOD:CANCEL');
    expect(parseCmEvents(text, NOW)).toEqual([]);
    expect(parseCmEvents(text, NOW, { disable: ['notCancelled'] })).toHaveLength(1);
  });

  it('keeps today and today+13, drops today+14 and ended events, by Bangkok date', () => {
    const mk = (start: string, end?: string) => run({ start: `DTSTART:${start}`, extra: end ? [`DTEND:${end}`] : [] });
    expect(mk('20261203T180000Z').length).toBe(1); // 4 Dec 01:00 Bangkok
    expect(mk('20261216T170000Z')).toEqual([]); // 17 Dec 00:00 Bangkok is today+14, outside
    expect(mk('20261216T163000Z').length).toBe(1); // 16 Dec 23:30 Bangkok is today+13, inside
    expect(mk('20261203T040000Z', '20261203T043000Z')).toEqual([]); // ended 11:30 Bangkok
    expect(mk('20261203T040000Z', '20261203T060000Z').length).toBe(1); // still running
    expect(mk('20261203T040000Z', 'garbage').length).toBe(0); // bad end: start is used, it has passed
  });

  it('sorts by start', () => {
    const a = event({ summary: 'Later', start: 'DTSTART:20261207T110000Z' });
    const b = event({ summary: 'Sooner', start: 'DTSTART:20261204T110000Z' });
    expect(parseCmEvents(calendar(a, b), NOW).map((e) => e.title)).toEqual(['Sooner', 'Later']);
  });

  it('throws on something that is not a calendar', () => {
    expect(() => parseCmEvents('<html>nope</html>', NOW)).toThrow();
    expect(() => parseCmEvents('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:x', NOW)).toThrow();
  });
});

describe('text shown for title and place', () => {
  it('removes links, e-mail addresses and invisible characters', () => {
    const dirty = 'Party https://x.com/a bit.ly/x www.foo.com test@example.com wa.me/123 mailto:test@example.com ‮gn​p';
    expect(cleanText(dirty)).toBe('Party gnp');
    expect(cleanText('Cafe Nimman, example.com/path')).toBe('Cafe Nimman');
    expect(run({ summary: 'Night out tinyurl.com/66123 bit.ly/x', location: 'https://maps.example/x' })[0]).toMatchObject({ title: 'Night out', place: '' });
    expect(run({ summary: 'Night out wa.me/66123' })).toHaveLength(0);
    expect(run({ location: 'Signal group' })).toHaveLength(0);
    for (const text of ['Party\\nLINE group', 'from\\nX', 'Party\tLINE group']) {
      expect(run({ summary: text })).toHaveLength(0);
      expect(run({ location: text })).toHaveLength(0);
    }
  });

  it('keeps script tags, quotes, closing tags, Thai text and $& as plain text', () => {
    const nasty = ['<script>alert(1)</script>', 'say "hi" & \'bye\'', '</li></ul><h1>x</h1>', 'งานเลี้ยง ภาษาไทย', 'price $& $1 $$'];
    for (const title of nasty) {
      const [e] = run({ summary: title.replace(/[,;\\]/g, '') });
      expect(e.title.replace(/\s+/g, ' ')).toBe(title.replace(/[,;\\]/g, '').replace(/\s+/g, ' '));
    }
  });
});

describe('the link rule on its own', () => {
  it('accepts exactly the Todo.Today Chiang Mai page shape', () => {
    expect(isTodoTodayLink(LINK)).toBe(true);
    expect(isTodoTodayLink('https://todo.today/chiang-mai/2026/12/05/a/b')).toBe(false);
    expect(isTodoTodayLink('https://todo.today/chiang-mai/2026/12/05/')).toBe(false);
    expect(isTodoTodayLink('https://todo.today/bangkok/2026/12/05/x')).toBe(false);
    expect(isTodoTodayLink('https://todo.today\\@evil.com/chiang-mai/2026/12/05/x')).toBe(false);
    expect(isTodoTodayLink(`${LINK}#frag`)).toBe(false);
    expect(isTodoTodayLink('https://todo.today/chiang-mai/2026/12/05/%zz')).toBe(false);
  });
});

describe('cleanText: what is taken out of a title or a place', () => {
  const removed: Array<[string, string]> = [
    [`Yoga sms:${PHONE_PLUS} ok`, 'Yoga ok'],
    [`Call tel:${PHONE_LOCAL} now`, 'Call now'],
    ['Hi mailto:someone' + AT + 'example.org there', 'Hi there'],
    [`Chat whatsapp:${PHONE_PLUS} now`, 'Chat now'],
    ['Chat line:abcdef now', 'Chat now'],
    ['Chat tg:resolve?domain=abc now', 'Chat now'],
    ['Map geo:18.78,98.98 here', 'Map here'],
    ['Call skype:live:abc123 now', 'Call now'],
    ['Join ssh://host/x now', 'Join now'],
    ['Join zoommtg://us02web.zoom.us/j/123456 now', 'Join now'],
    ['Join HTTPS://EXAMPLE.ORG/x now', 'Join now'],
    ['Meet localhost:8080/admin now', 'Meet now'],
    ['Meet foo.example:8443/x?y=1 now', 'Meet now'],
    ['Meet at box:8080/path now', 'Meet at now'],
    ['Join 192.168.1.20:8080/x or 10.0.0.1 now', 'Join or now'],
    ['Club ตลาด.ไทย open', 'Club open'],
    ['Club café.fr open', 'Club open'],
    ['Club пример.рф/путь open', 'Club open'],
    [`Call ${PHONE_SPACED} tonight`, 'Call tonight'],
    ['Call 081-234-5678 tonight', 'Call tonight'],
    ['Call 081.234.5678 tonight', 'Call tonight'],
    ['Call (081) 234-5678 tonight', 'Call tonight'],
    ['Call ๐๘๑-๒๓๔-๕๖๗๘ tonight', 'Call tonight'],
    ['Contact โทร081-234-5678 now', 'Contact โทร now'],
    ['Call ' + ['081', '234', '5678'].join(' - ') + ' tonight', 'Call tonight'],
    ['Call ' + ['081', '234', '5678'].join('–') + ' tonight', 'Call tonight'],
    [`Call ${PHONE_PLUS} tonight`, 'Call tonight'],
    ['Info ?utm_source=x&a=b here', 'Info here'],
    ['See /path/to/thing ok', 'See ok'],
    ['Dr.Mark talk', 'talk'],
    ['Visit bit\u00ad.ly/secret now', 'Visit now'],
    ['Visit bit\u24c2\u00ad.ly/secret now', 'Visit now'],
    ['Visit bit\u24c2\u200d.ly/secret now', 'Visit now'],
    ['Visit bit\u24c2\ufe0f.ly/secret now', 'Visit now'],
    ['Visit bit\u2139\u00ad.ly/secret now', 'Visit now'],
    ['Visit bit\u2139\u200d.ly/secret now', 'Visit now'],
    ['Visit bit\u2139\ufe0f.ly/secret now', 'Visit now'],
    ['Visit bit\u2122\u00ad.ly/secret now', 'Visit now'],
    ['Visit bit\u2122\u200d.ly/secret now', 'Visit now'],
    ['Visit bit\u2122\ufe0f.ly/secret now', 'Visit now'],
    ['Visit bit\u200d.ly/secret now', 'Visit now'],
    ['Visit bit\ufe0f.ly/secret now', 'Visit now'],
    ['Party \u{1F468}\u200d\u{1F469}\u200d\u{1F467} \u2764\ufe0f', 'Party \u{1F468}\u200d\u{1F469}\u200d\u{1F467} \u2764\ufe0f'],
    ['Hall ' + ['081', '23:45', '678'].join(' ') + ' now', 'Hall now'],
    ['Hall ' + ['john', '12345678', 'smith'].join('') + '@' + 'example.com now', 'Hall now'],
    ['Hall https://x.com/invite/12345678/secret now', 'Hall now'],
    ['Hall ' + ['081', '234', '5678'].join(':') + ' now', 'Hall now'],
    ['Hall ' + ['081', '234', '5678'].join(': ') + ' now', 'Hall now'],
    ['Call ' + ['081', '234', '5678'].join(' ( / ) ') + ' now', 'Call now'],
    ['Hall ' + ['081', '234', '5678'].join(' · ') + ' now', 'Hall now'],
    ['Hall [2001:db8::1]:8080/private-invite now', 'Hall now'],
    ['Hall 2001:db8:0:0:0:0:0:1 now', 'Hall now'],
    ['Hall chat。example/invite now', 'Hall now'],
  ];
  for (const [input, expected] of removed) {
    it(`"${input}" becomes "${expected}"`, () => {
      expect(cleanText(input)).toBe(expected);
    });
  }

  const kept = ['Start 18:30 sharp', 'Doors 18:30-20:00', 'Open 9:00 - 17:00', '5 Dec 2026 - 6 Dec 2026', 'Level 1.5–3 padel', 'Room 12 floor 3', '2 for 1 drinks', 'Call 1234567 ok', 'w/ Ricky Brown', 'Thu 3 Dec, 18:30', 'Start 18:30:00', 'Doors 18:30-20:00', '10:00-12:00, 13:00-15:00', 'Room 5, 18:30:00-20:00:00'];
  for (const text of kept) {
    it(`"${text}" is left as it is`, () => {
      expect(cleanText(text)).toBe(text);
    });
  }
});

describe('calendar-level lines', () => {
  const wrap = (...head: string[]) => ['BEGIN:VCALENDAR', ...head, 'BEGIN:VEVENT', ...event(), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  it('a cancelled calendar stays cancelled whatever a nested part says', () => {
    expect(parseCmEvents(wrap('METHOD:CANCEL', 'BEGIN:VTIMEZONE', 'METHOD:PUBLISH', 'END:VTIMEZONE'), NOW)).toEqual([]);
    expect(parseCmEvents(wrap('BEGIN:VTIMEZONE', 'TZID:X', 'END:VTIMEZONE', 'METHOD:CANCEL'), NOW)).toEqual([]);
    expect(parseCmEvents(wrap('METHOD:PUBLISH'), NOW)).toHaveLength(1);
  });
  it('a line that does not parse breaks the calendar', () => {
    expect(() => parseCmEvents(wrap('garbage'), NOW)).toThrow();
    expect(() => parseCmEvents(wrap('this is garbage:yes'), NOW)).toThrow();
    expect(parseCmEvents(wrap('X-WR-CALNAME:Events', 'CALSCALE:GREGORIAN'), NOW)).toHaveLength(1);
  });
});

describe('the calendar must be one well-formed VCALENDAR', () => {
  const ev = ['BEGIN:VEVENT', ...event(), 'END:VEVENT'];
  const ok = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...ev, 'END:VCALENDAR'];
  const parse = (lines: string[]) => parseCmEvents(lines.join('\r\n'), NOW);

  it('accepts the plain shape, blank lines around it, and a nested alarm', () => {
    expect(parse(ok)).toHaveLength(1);
    expect(parse(['', ...ok, '', ''])).toHaveLength(1);
    expect(parse(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...event(), 'BEGIN:VALARM', 'ACTION:AUDIO', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'])).toHaveLength(1);
  });

  const broken: Array<[string, string[]]> = [
    ['a line before BEGIN:VCALENDAR', ['junk', ...ok]],
    ['a line after END:VCALENDAR', [...ok, 'junk']],
    ['a lower-case BEGIN:VCALENDAR', ['begin:vcalendar', ...ok.slice(1)]],
    ['BEGIN:VCALENDAR with trailing text', ['BEGIN:VCALENDAR x', ...ok.slice(1)]],
    ['two calendars', [...ok, ...ok]],
    ['a second BEGIN:VCALENDAR inside', ['BEGIN:VCALENDAR', 'BEGIN:VCALENDAR', ...ev, 'END:VCALENDAR', 'END:VCALENDAR']],
    ['an END that closes the wrong component', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...event(), 'END:VALARM', 'END:VCALENDAR']],
    ['an unclosed alarm', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...event(), 'BEGIN:VALARM', 'END:VEVENT', 'END:VCALENDAR']],
    ['an unclosed event', ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', ...event(), 'END:VCALENDAR']],
    ['an END with nothing open', ['BEGIN:VCALENDAR', 'END:VEVENT', 'END:VCALENDAR']],
    ['an event inside another component', ['BEGIN:VCALENDAR', 'BEGIN:VTODO', ...ev, 'END:VTODO', 'END:VCALENDAR']],
    ['an event after the calendar closed', ['BEGIN:VCALENDAR', 'END:VCALENDAR', ...ev]],
    ['no END:VCALENDAR', ['BEGIN:VCALENDAR', ...ev]],
    ['an empty text', ['']],
  ];
  for (const [name, lines] of broken) {
    it(`throws on ${name}`, () => {
      expect(() => parse(lines)).toThrow();
    });
  }
});
