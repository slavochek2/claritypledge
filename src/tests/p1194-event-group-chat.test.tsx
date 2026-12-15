/**
 * @file p1194-event-group-chat.test.tsx
 * @description P1194 — the event group chat link is a button for registered
 * attendees and absent (not hidden) for everyone else.
 *
 * The RLS half follows the p1149-messages-rls convention: vitest here runs with a
 * stubbed Supabase URL and no live credentials, so the database gate is proven by
 * asserting the migration's policy SQL and by proving no client read path can
 * substitute a caller-side check for it.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyGroupChat, validateGroupChatUrl } from '@/app/prototypes/events/group-chat-utils';
import { MemoryRouter } from 'react-router-dom';
import type { EventWithHost } from '@/app/types';
import { GroupChatBlock } from '@/app/prototypes/events/components/GroupChatBlock';
import { EventPageGroupChat } from '@/app/prototypes/events/components/EventPageGroupChat';

const R = (p: string) => readFileSync(join(process.cwd(), p), 'utf-8');
const MIGRATION = R('supabase/migrations/20260831120000_p1193_event_private_info.sql');
const SERVICE = R('src/app/data/events-service-real.ts');
const DETAIL = R('src/app/prototypes/events/components/EventDetail.tsx');

const SELECT_POLICY = MIGRATION.slice(
  MIGRATION.indexOf('CREATE POLICY "Private info visible to host and registered attendees"'),
  MIGRATION.indexOf('CREATE POLICY "Hosts can create private info for their events"')
);

describe('classifyGroupChat', () => {
  it('names the app so an attendee knows what is about to open', () => {
    expect(classifyGroupChat('https://chat.whatsapp.com/LE3vZpemno4F9gh0FODt1m').label).toBe('Join WhatsApp group');
    expect(classifyGroupChat('https://t.me/+abc123').label).toBe('Join Telegram group');
    expect(classifyGroupChat('https://signal.group/#abc').label).toBe('Join Signal group');
    expect(classifyGroupChat('https://discord.gg/abc').label).toBe('Join Discord server');
  });

  it('falls back to a neutral label for an unknown host, never to a wrong app name', () => {
    expect(classifyGroupChat('https://example.com/group').label).toBe('Join group chat');
    expect(classifyGroupChat('').label).toBe('Join group chat');
  });

  it('matches on host, not on the string appearing anywhere in the URL', () => {
    // A path or query that merely mentions the provider must not claim it.
    expect(classifyGroupChat('https://evil.example/?next=chat.whatsapp.com').provider).toBe('other');
  });
});

describe('validateGroupChatUrl', () => {
  it('accepts an empty value — the field is optional', () => {
    expect(validateGroupChatUrl('')).toBeNull();
    expect(validateGroupChatUrl('   ')).toBeNull();
  });

  it('rejects a link without a scheme rather than silently building one', () => {
    expect(validateGroupChatUrl('chat.whatsapp.com/abc')).toMatch(/https:\/\//);
  });

  it('rejects a javascript: URL', () => {
    expect(validateGroupChatUrl('javascript:alert(1)')).not.toBeNull();
  });
});

describe('GroupChatBlock', () => {
  it('renders the join button when the service returned a URL', () => {
    render(<GroupChatBlock url="https://chat.whatsapp.com/abc" />);
    const link = screen.getByTestId('group-chat-link');
    expect(link).toHaveAttribute('href', 'https://chat.whatsapp.com/abc');
    expect(link).toHaveTextContent('Join WhatsApp group');
  });

  it('renders nothing at all when there is no URL and no locked state asked for', () => {
    const { container } = render(<GroupChatBlock url={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the reason to register — never a link — in the locked state', () => {
    render(<GroupChatBlock url={null} showLockedState />);
    expect(screen.getByTestId('group-chat-locked')).toBeInTheDocument();
    expect(screen.queryByTestId('group-chat-link')).toBeNull();
  });

  it('drops a non-http scheme rather than rendering it as an href', () => {
    const { container } = render(<GroupChatBlock url={'javascript:alert(1)'} />);
    expect(container).toBeEmptyDOMElement();
  });

  // Founder decision 2026-09-11: one line that fits every in-person event. The
  // hike-only words ("rides to the mountain") went; the lift offer stayed, since
  // it is true of any in-person event in Chiang Mai.
  it('locked copy fits any in-person event, not only a hike', () => {
    render(<GroupChatBlock url={null} showLockedState />);
    const text = screen.getByTestId('group-chat-locked').textContent ?? '';
    expect(text).not.toMatch(/mountain/i);
    expect(text).toMatch(/questions/i);
  });

  it('unlocked caption fits any in-person event, not only a hike', () => {
    render(<GroupChatBlock url="https://chat.whatsapp.com/abc" />);
    const text = screen.getByTestId('group-chat-block').textContent ?? '';
    expect(text).not.toMatch(/mountain/i);
    expect(text).toMatch(/questions/i);
  });
});

// P1811: a hike that asks about transport keeps rides in the event chat automatically (no switch); every other event keeps the one line.
describe('the locked group-chat line, and the member block on every event', () => {
  const event = (over: object) => ({ id: 'e', hasGroupChat: true, datetime: '2099-01-01T00:00:00Z', ...over }) as unknown as EventWithHost;
  const LOCKED = "Register and you'll get an invitation to our private WhatsApp group, right here. Last-minute changes, questions, and getting there. If you need a lift, just ask.";
  const ridesLocked = "Register and you'll get an invitation to our private WhatsApp group, right here. Announcements, photos, and last-minute messages on the day. Rides are arranged in the event chat.";
  it.each([
    ['a hike that does not ask about transport', { flow: 'social-hike', hikeRegistration: 'when' }, LOCKED, false],
    ['a hike with the optional form', { flow: 'social-hike', hikeRegistration: 'optional' }, LOCKED, false],
    ['a Clarity Night', { flow: 'clarity-night' }, LOCKED, false],
    ['a plain event', {}, LOCKED, false],
    ['a hike that asks about transport', { flow: 'social-hike', hikeRegistration: 'all' }, ridesLocked, true],
    ['a hike, form never set (asks everything)', { flow: 'social-hike' }, ridesLocked, true],
  ])('%s', (_name, over, lockedText, rides) => {
    const page = (member: boolean, url: string | null) => render(
      <MemoryRouter><EventPageGroupChat event={event(over)} groupChatUrl={url} viewerId={undefined} member={member} calendar={null} /></MemoryRouter>,
    );
    const locked = page(false, null);
    expect(locked.container.textContent).toBe(lockedText);
    locked.unmount();
    const open = page(true, 'https://chat.whatsapp.com/abc');
    if (!rides) {
      // Old presentation: the group-chat block alone, no action block, no Event chat.
      expect(screen.queryByTestId('open-event-chat')).toBeNull();
      expect(screen.queryByTestId('event-action-block')).toBeNull();
      expect(open.container.textContent).not.toContain('Event chat');
      return;
    }
    expect(screen.getByTestId('open-event-chat')).toHaveTextContent('Event chat');
    expect(screen.getByTestId('group-chat-link')).toHaveTextContent('WhatsApp group: last-minute news on the day');
    expect(open.container.textContent).not.toMatch(/hike chat/i);
  });
});

describe('P1194 RLS: event_private_info is not publicly readable', () => {
  it('RLS is enabled before any policy is declared', () => {
    const rlsIdx = MIGRATION.indexOf('ALTER TABLE public.event_private_info ENABLE ROW LEVEL SECURITY');
    expect(rlsIdx).toBeGreaterThan(-1);
    expect(MIGRATION.indexOf('CREATE POLICY')).toBeGreaterThan(rlsIdx);
  });

  it('the SELECT policy is not USING (true) and requires host or RSVP', () => {
    expect(SELECT_POLICY).not.toMatch(/USING\s*\(\s*true\s*\)/);
    expect(SELECT_POLICY).toMatch(/events/);
    expect(SELECT_POLICY).toMatch(/event_rsvps/);
    expect(SELECT_POLICY).toMatch(/auth\.uid\(\)/);
  });

  it('the SELECT policy scopes both branches to the row being read, not to any event', () => {
    expect(SELECT_POLICY).toMatch(/e\.id = event_private_info\.event_id/);
    expect(SELECT_POLICY).toMatch(/r\.event_id = event_private_info\.event_id/);
  });

  it('the UPDATE policy carries a WITH CHECK — a host must not repoint a row at another event', () => {
    const updatePolicy = MIGRATION.slice(
      MIGRATION.indexOf('CREATE POLICY "Hosts can update private info for their events"'),
      MIGRATION.indexOf('CREATE POLICY "Hosts can delete private info for their events"')
    );
    expect(updatePolicy).toMatch(/WITH CHECK/);
  });

  it('the has_group_chat flag is maintained by trigger, not by the client', () => {
    expect(MIGRATION).toMatch(/CREATE TRIGGER trg_sync_event_has_group_chat/);
    expect(MIGRATION).toMatch(/SET search_path = ''/);
    // The client never writes the public flag.
    expect(SERVICE).not.toMatch(/has_group_chat:/);
  });
});

describe('P1194: the URL never reaches an unauthorized client', () => {
  it('the group chat is fetched from its own table, never joined onto a public events query', () => {
    expect(SERVICE).toMatch(/from\('event_private_info'\)/);

    // Every mention of the column must sit under an event_private_info query.
    // Walking back to the nearest preceding table name is stricter than a split:
    // it catches the column being smuggled into a select on any other table.
    const tableRefs = [...SERVICE.matchAll(/from\('(\w+)'\)/g)];
    for (const hit of SERVICE.matchAll(/group_chat_url/g)) {
      const preceding = tableRefs.filter(t => t.index! < hit.index!).pop();
      expect(preceding?.[1]).toBe('event_private_info');
    }
  });

  it('the read path has no caller-side authorization branch standing in for RLS', () => {
    const accessor = SERVICE.slice(
      SERVICE.indexOf('async getEventGroupChatUrl'),
      SERVICE.indexOf('isEventFull(event: EventWithHost)')
    );
    expect(accessor).toMatch(/event_private_info/);
    // No isUserRsvpd / host_id comparison here: a caller-side check would imply the
    // value had already been fetched and was merely being withheld.
    expect(accessor).not.toMatch(/isUserRsvpd|host_id/);
  });

  it('a failed group chat write is reported, never swallowed under a success toast', () => {
    // BOTH call sites, not just updateEvent. The first version of this test sliced
    // only the update path and so could not see createEvent discarding the same
    // boolean — the identical defect, one function away.
    const callSites = [...SERVICE.matchAll(/upsertGroupChatUrl\(/g)];
    // One definition + two call sites.
    expect(callSites.length).toBeGreaterThanOrEqual(3);
    for (const hit of callSites) {
      const line = SERVICE.slice(SERVICE.lastIndexOf('\n', hit.index!) + 1, hit.index!);
      // Either the definition itself, or a call whose result is bound to something.
      expect(line).toMatch(/function |const wrote = await /);
    }
    expect(SERVICE).toMatch(/groupChatWriteFailed = true/);
  });

  it('the edit form does not turn a failed READ into a delete', () => {
    const edit = R('src/app/prototypes/events/components/EditEvent.tsx');
    // A null read on an event that HAS a link means "unknown", not "cleared".
    expect(edit).toMatch(/setGroupChatLoadFailed\(true\)/);
    // And an unknown value must be omitted from the payload, never sent as ''.
    expect(edit).toMatch(/groupChatLoadFailed && !groupChatUrl\.trim\(\) \? \{\}/);
  });

  it('the mock service matches attendees on the field the mock actually stores', () => {
    const mock = R('src/app/data/events-service-mock.ts');
    const accessor = mock.slice(
      mock.indexOf('async getEventGroupChatUrl'),
      mock.indexOf('async createEvent')
    );
    // MockEvent attendees carry `id`. Matching on `profileId` silently made every
    // RSVP'd non-host see the locked state forever.
    expect(accessor).toMatch(/a\.id === mockCurrentUser\.id/);
    expect(accessor).not.toMatch(/a\.profileId/);
  });

  it('the event page only asks for the link once the viewer is host or registered', () => {
    expect(DETAIL).toMatch(/if \(!eventId \|\| \(!isRsvpd && !isHostOfEvent\)\)/);
  });
});
