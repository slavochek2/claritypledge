/**
 * P1746: Meeting rooms for online events — calendar exports, ICS escaping/folding,
 * room URL derivation, location gating, and returnTo validation.
 */
import { describe, it, expect } from 'vitest';
import {
  buildICSContent,
  escapeICSText,
  foldICSLine,
  getEventRoomUrl,
  getGoogleCalendarUrl,
  getOffice365Url,
  getOutlookUrl,
  type ICSEventData,
} from '@/app/prototypes/events/utils';
import { eventLocationState } from '@/app/prototypes/events/components/EventLocationRow';
import { safeEventReturnTo } from '@/app/prototypes/events/registration-landing'; // P1855: moved here
import { locationValidationError } from '@/app/prototypes/events/components/MeetingModeField';
import { meetingModeOf } from '@/app/types/event-fields';
import { eventOptionalCreateColumns } from '@/app/data/event-create-columns';
import { eventUpdateColumns } from '@/app/data/event-write-columns';
import type { CreateEventInput } from '@/app/data/events-service.interface';

const BASE_EVENT: ICSEventData = {
  id: 'evt-p1746-1',
  title: 'Change-Lead Fishbowl',
  slug: 'change-lead-fishbowl-2026-12-10',
  description: 'A structured online conversation for change leads.',
  location: '',
  startDate: new Date('2026-12-10T18:00:00Z'),
  endDate: new Date('2026-12-10T19:30:00Z'),
};

const FIXED_NOW = new Date('2026-12-01T12:00:00Z');

function unfoldICS(ics: string): string {
  return ics.replace(/\r\n /g, '');
}

function getICSProp(ics: string, prop: string): string {
  const unfolded = unfoldICS(ics);
  const line = unfolded.split('\r\n').find((l) => l.startsWith(`${prop}:`));
  if (line === undefined) throw new Error(`Missing ICS property ${prop}`);
  return line.slice(prop.length + 1);
}

describe('P1746 getEventRoomUrl', () => {
  it('builds an absolute room URL from an explicit origin', () => {
    expect(getEventRoomUrl('fishbowl-2026', 'https://claritypledge.com')).toBe(
      'https://claritypledge.com/events/fishbowl-2026/room',
    );
    expect(getEventRoomUrl('fishbowl-2026', 'https://claritypledge.com/')).toBe(
      'https://claritypledge.com/events/fishbowl-2026/room',
    );
  });

  it('builds a short /m/:code URL when eventId is provided', () => {
    expect(
      getEventRoomUrl('long-slug', 'https://claritypledge.com', 'd5adf0da-c1f6-4f60-b100-83c943aa75b4'),
    ).toBe('https://claritypledge.com/m/d5adf0da');
  });

  it('uses the short /m/:code URL in buildICSContent and getGoogleCalendarUrl when eventId is provided', () => {
    const evt: ICSEventData = {
      ...BASE_EVENT,
      eventId: 'd5adf0da-c1f6-4f60-b100-83c943aa75b4',
      meetingMode: 'online_cp',
      location: 'Ignored Physical Address',
    };

    const ics = buildICSContent(evt, FIXED_NOW);
    expect(getICSProp(ics, 'LOCATION')).toMatch(/\/m\/d5adf0da$/);
    expect(getICSProp(ics, 'DESCRIPTION')).toContain('/m/d5adf0da');

    const google = new URL(getGoogleCalendarUrl(evt));
    expect(google.searchParams.get('location')).toMatch(/\/m\/d5adf0da$/);
    expect(google.searchParams.get('details')).toContain('/m/d5adf0da');
  });
});

describe('P1746 buildICSContent for online_cp events', () => {
  it('puts the full absolute room link in LOCATION and at the start of DESCRIPTION even when description > 200 chars', () => {
    const roomUrl = 'https://claritypledge.com/events/change-lead-fishbowl-2026-12-10/room';
    const longDescription = 'This is a detailed event description. '.repeat(20); // > 700 chars
    expect(longDescription.length).toBeGreaterThan(200);

    const ics = buildICSContent(
      {
        ...BASE_EVENT,
        meetingMode: 'online_cp',
        roomUrl,
        location: 'Old Preserved Address, 123 Main St',
        description: longDescription,
      },
      FIXED_NOW,
    );

    const locationVal = getICSProp(ics, 'LOCATION');
    const descriptionVal = getICSProp(ics, 'DESCRIPTION');

    expect(locationVal).toBe(roomUrl);
    expect(descriptionVal.startsWith(roomUrl)).toBe(true);
    expect(descriptionVal).toContain(`${roomUrl}\\n\\nThis is a detailed event description.`);
  });

  it('derives the room URL from slug when roomUrl is omitted', () => {
    const ics = buildICSContent(
      {
        ...BASE_EVENT,
        meetingMode: 'online_cp',
        description: 'Short description',
      },
      FIXED_NOW,
    );

    const expectedSuffix = `/events/${BASE_EVENT.slug}/room`;
    expect(getICSProp(ics, 'LOCATION').endsWith(expectedSuffix)).toBe(true);
    expect(getICSProp(ics, 'LOCATION')).toMatch(/^https?:\/\//);
    expect(getICSProp(ics, 'DESCRIPTION')).toContain(expectedSuffix);
  });

  it('keeps stored location for in_person and online_external events', () => {
    const ics = buildICSContent(
      {
        ...BASE_EVENT,
        meetingMode: 'online_external',
        location: 'https://meet.google.com/abc-defg-hij',
      },
      FIXED_NOW,
    );

    expect(getICSProp(ics, 'LOCATION')).toBe('https://meet.google.com/abc-defg-hij');
    expect(getICSProp(ics, 'DESCRIPTION')).not.toContain('/room');
  });
});

describe('P1746 ICS escaping and truncation before escaping', () => {
  it('escapes backslashes, commas, semicolons, and newlines per RFC 5545', () => {
    expect(escapeICSText('A\\B, C; D\nE\r\nF')).toBe('A\\\\B\\, C\\; D\\nE\\nF');
  });

  it('truncates raw text BEFORE escaping so a 200-char cutoff never leaves half an escape', () => {
    // Character at index 199 (the 200th char) is a newline, followed by more text.
    // Escaping before truncation would produce `...a\n` (201 chars) and cut it to `...a\` (invalid half-escape!).
    const descWithNewlineAtBoundary = 'a'.repeat(199) + '\nmore text after boundary';
    const icsNewline = buildICSContent({ ...BASE_EVENT, description: descWithNewlineAtBoundary }, FIXED_NOW);
    const descVal1 = getICSProp(icsNewline, 'DESCRIPTION');
    expect(descVal1).toBe('a'.repeat(199) + '\\n');
    // Must not end with an odd number of trailing backslashes (a dangling escape)
    expect(descVal1.match(/\\+$/)?.[0].length ?? 0).toBe(0);

    // Character at index 199 is a backslash, followed by more text.
    const descWithBackslashAtBoundary = 'b'.repeat(199) + '\\trailing';
    const icsBackslash = buildICSContent({ ...BASE_EVENT, description: descWithBackslashAtBoundary }, FIXED_NOW);
    const descVal2 = getICSProp(icsBackslash, 'DESCRIPTION');
    expect(descVal2).toBe('b'.repeat(199) + '\\\\');

    // Commas and semicolons right at the boundary are also fully escaped.
    const descWithCommaAndSemicolon = 'c'.repeat(198) + ',;after';
    const icsPunct = buildICSContent({ ...BASE_EVENT, description: descWithCommaAndSemicolon }, FIXED_NOW);
    expect(getICSProp(icsPunct, 'DESCRIPTION')).toBe('c'.repeat(198) + '\\,\\;');
  });

  it('escapes SUMMARY and LOCATION too', () => {
    const ics = buildICSContent(
      {
        ...BASE_EVENT,
        title: 'Talk, Q&A; Part\\1',
        location: 'Golden Gate Park, San Francisco; Gate\\2',
      },
      FIXED_NOW,
    );
    expect(getICSProp(ics, 'SUMMARY')).toBe('Talk\\, Q&A\\; Part\\\\1');
    expect(getICSProp(ics, 'LOCATION')).toBe('Golden Gate Park\\, San Francisco\\; Gate\\\\2');
  });
});

describe('P1746 RFC 5545 UTF-8 75-octet line folding', () => {
  const encoder = new TextEncoder();

  it('folds lines at most 75 UTF-8 octets per physical line and unfolds cleanly', () => {
    const longLine = 'DESCRIPTION:' + 'x'.repeat(200);
    const folded = foldICSLine(longLine);
    const physicalLines = folded.split('\r\n');

    expect(physicalLines.length).toBeGreaterThan(1);
    for (const line of physicalLines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(physicalLines.slice(1).every((l) => l.startsWith(' '))).toBe(true);
    expect(unfoldICS(folded)).toBe(longLine);
  });

  it('never splits a 4-byte emoji or 2/3-byte UTF-8 character across a 75-octet fold boundary', () => {
    // 73 ASCII bytes + 4-byte emoji (total 77 bytes > 75) -> emoji must move whole to next line.
    const emojiLine = 'a'.repeat(73) + '🎉' + 'b'.repeat(70) + '日本語' + 'é'.repeat(20);
    const folded = foldICSLine(emojiLine);
    const physicalLines = folded.split('\r\n');

    expect(physicalLines[0]).toBe('a'.repeat(73));
    expect(physicalLines[1].startsWith(' 🎉')).toBe(true);

    for (const line of physicalLines) {
      const bytes = encoder.encode(line);
      expect(bytes.length).toBeLessThanOrEqual(75);
      // Decoding with fatal: true verifies no multi-byte UTF-8 sequence was split.
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      expect(decoded).toBe(line);
      // No lone UTF-16 surrogates either.
      expect(line).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    }

    expect(unfoldICS(folded)).toBe(emojiLine);
  });

  it('folds every physical line of buildICSContent to <= 75 UTF-8 octets', () => {
    const ics = buildICSContent(
      {
        ...BASE_EVENT,
        meetingMode: 'online_cp',
        roomUrl: 'https://claritypledge.com/events/change-lead-fishbowl-2026-12-10/room',
        title: 'Clarity Night 🌍 — Gespräche über Veränderung, Mut; und Klarheit',
        description: '🎉 '.repeat(120) + 'Long multilingual description: üöä 日本語.',
      },
      FIXED_NOW,
    );

    const physicalLines = ics.split('\r\n').filter((l) => l.length > 0);
    for (const line of physicalLines) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});

describe('P1746 Google, Outlook, and Office 365 calendar URLs for online_cp events', () => {
  const roomUrl = 'https://claritypledge.com/events/change-lead-fishbowl-2026-12-10/room';
  const veryLongDescription = 'Paragraph about the fishbowl format and preparation. '.repeat(20); // > 1000 chars

  it('keeps the full room link intact in location and at the start of details/body when description > 500 chars', () => {
    expect(veryLongDescription.length).toBeGreaterThan(500);
    const evt: ICSEventData = {
      ...BASE_EVENT,
      meetingMode: 'online_cp',
      roomUrl,
      location: 'Ignored Physical Address',
      description: veryLongDescription,
    };

    const google = new URL(getGoogleCalendarUrl(evt));
    expect(google.searchParams.get('location')).toBe(roomUrl);
    expect(google.searchParams.get('details')?.startsWith(roomUrl)).toBe(true);
    expect(google.searchParams.get('details')?.length).toBeLessThanOrEqual(500);

    const outlook = new URL(getOutlookUrl(evt));
    expect(outlook.searchParams.get('location')).toBe(roomUrl);
    expect(outlook.searchParams.get('body')?.startsWith(roomUrl)).toBe(true);
    expect(outlook.searchParams.get('body')?.length).toBeLessThanOrEqual(500);

    const office = new URL(getOffice365Url(evt));
    expect(office.searchParams.get('location')).toBe(roomUrl);
    expect(office.searchParams.get('body')?.startsWith(roomUrl)).toBe(true);
    expect(office.searchParams.get('body')?.length).toBeLessThanOrEqual(500);
  });
});

describe('P1746 helpers: meetingMode mapping, location gating, validation, and returnTo safety', () => {
  it('defaults unknown or missing meeting_mode to in_person', () => {
    expect(meetingModeOf(undefined)).toBe('in_person');
    expect(meetingModeOf(null)).toBe('in_person');
    expect(meetingModeOf('bogus')).toBe('in_person');
    expect(meetingModeOf('online_cp')).toBe('online_cp');
    expect(meetingModeOf('online_external')).toBe('online_external');
  });

  it('maps meetingMode to meeting_mode in create and update column builders', () => {
    const base = { title: 't' } as CreateEventInput;
    expect(eventOptionalCreateColumns(base)).not.toHaveProperty('meeting_mode');
    expect(eventOptionalCreateColumns({ ...base, meetingMode: 'online_cp' })).toHaveProperty('meeting_mode', 'online_cp');
    expect(eventUpdateColumns({ meetingMode: 'online_external' })).toEqual({ meeting_mode: 'online_external' });
    expect(eventUpdateColumns({ title: 'x' })).not.toHaveProperty('meeting_mode');
  });

  it('gates location for online_cp and online_external for non-registrant non-hosts only', () => {
    const cpEvent = { location: '', meetingMode: 'online_cp' as const };
    expect(eventLocationState(cpEvent, false, false).locationGated).toBe(true);
    expect(eventLocationState(cpEvent, true, false).locationGated).toBe(false);
    expect(eventLocationState(cpEvent, false, true).locationGated).toBe(false);

    const extEvent = { location: 'Online — Zoom TBA', meetingMode: 'online_external' as const };
    expect(eventLocationState(extEvent, false, false).locationGated).toBe(true);
    expect(eventLocationState(extEvent, true, false).locationGated).toBe(false);

    const inPersonEvent = { location: 'Golden Gate Park', meetingMode: 'in_person' as const };
    expect(eventLocationState(inPersonEvent, false, false).locationGated).toBe(false);
  });

  it('does not require address for online_cp, requires address when switching back to in_person', () => {
    expect(locationValidationError('online_cp', '')).toBeNull();
    expect(locationValidationError('in_person', '')).not.toBeNull();
    expect(locationValidationError('in_person', 'Golden Gate Park')).toBeNull();
    expect(locationValidationError('online_external', '')).not.toBeNull();
    expect(locationValidationError('online_external', 'https://zoom.us/j/123')).toBeNull();
  });

  it('accepts only safe relative returnTo paths under /events/:slug/', () => {
    expect(safeEventReturnTo('/events/my-slug/room', 'my-slug')).toBe('/events/my-slug/room');
    expect(safeEventReturnTo('/events/my-slug/room?prep=1', 'my-slug')).toBe('/events/my-slug/room?prep=1');
    expect(safeEventReturnTo('/events/other-slug/room', 'my-slug')).toBeNull();
    expect(safeEventReturnTo('https://evil.com/events/my-slug/room', 'my-slug')).toBeNull();
    expect(safeEventReturnTo('//evil.com/events/my-slug/room', 'my-slug')).toBeNull();
    expect(safeEventReturnTo('/events/my-slug/../other', 'my-slug')).toBeNull();
    expect(safeEventReturnTo('/events/my-slug/%2e%2e/other', 'my-slug')).toBeNull(); // P1855
    expect(safeEventReturnTo(null, 'my-slug')).toBeNull();
  });
});
