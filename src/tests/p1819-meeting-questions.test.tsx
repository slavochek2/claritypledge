// @vitest-environment jsdom
/**
 * P1819 registration questions: the meeting-kind model and its server allowlist, the signed-out draft, the form,
 * the register RPC wrapper and the plain "places left" line.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const rpc = vi.hoisted(() => vi.fn());
const guardSeatWrite = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, from: vi.fn() } }));
vi.mock('@/lib/session-guard', async (orig) => ({ ...(await orig<typeof import('@/lib/session-guard')>()), guardSeatWrite }));
vi.mock('@/lib/event-emails', () => ({ invokeEventEmails: vi.fn() }));
vi.mock('@/lib/list-return-cache', () => ({ clearListReturnCache: vi.fn() }));

import {
  MEETING_KIND_KEYS, MEETING_KINDS, MEETING_KIND_GROUPS, isLinkedinProfileUrl, meetingMissingKeys, normalizeLinkedinUrl,
} from '@/app/data/meeting-question-model';
import { readMeetingDraft, saveMeetingDraft } from '@/app/data/meeting-draft';
import { DRAFT_TTL_MS, draftKey, readRegistrationDraft } from '@/app/data/registration-draft';
import { registerWithMeetingAnswers } from '@/app/data/meeting-registration';
import { MeetingRegistrationQuestions, MEETING_COPY } from '@/app/prototypes/events/components/MeetingRegistrationQuestions';
import { PlainPlacesLeftLine, placesLeft } from '@/app/prototypes/events/components/PlainPlacesLeftLine';

const ANSWERS = { linkedin: 'https://www.linkedin.com/in/jane-doe', frequency: 'weekly' as const, kinds: ['kickoff', 'hiring'] };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  guardSeatWrite.mockResolvedValue(true);
});

describe('model', () => {
  it('has 23 distinct keys and no "Another meeting"', () => {
    expect(MEETING_KIND_KEYS).toHaveLength(23);
    expect(new Set(MEETING_KIND_KEYS).size).toBe(23);
    expect(MEETING_KINDS.some((k) => /another meeting/i.test(k.label))).toBe(false);
    expect(MEETING_KIND_GROUPS.length).toBeGreaterThan(0);
  });

  it('keys equal the server allowlist in the latest migration that defines it', () => {
    const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261210120000_p1819_more_meeting_kinds.sql'), 'utf8');
    const body = /SELECT ARRAY\[([\s\S]*?)\]::text\[\]/.exec(sql)?.[1] ?? '';
    const server = [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(server.length).toBe(23);
    expect(new Set(server)).toEqual(new Set(MEETING_KIND_KEYS));
  });

  it.each([
    ['linkedin.com/in/jane-doe', 'https://linkedin.com/in/jane-doe'],
    ['http://www.linkedin.com/in/jane-doe/?utm=x', 'https://www.linkedin.com/in/jane-doe'],
    ['https://de.linkedin.com/in/jane_doe#a', 'https://de.linkedin.com/in/jane_doe'],
  ])('normalizeLinkedinUrl accepts %s', (input, out) => {
    const got = normalizeLinkedinUrl(input);
    expect(got).toBe(out);
    expect(isLinkedinProfileUrl(got as string)).toBe(true);
  });

  it.each(['', 'https://evil.com/in/jane', 'https://linkedin.com/company/acme', 'https://linkedin.com.evil.com/in/jane', 'javascript:alert(1)'])(
    'normalizeLinkedinUrl rejects %j', (input) => {
      expect(normalizeLinkedinUrl(input)).toBeNull();
    });

  it('meetingMissingKeys flags kinds for 0, 4, duplicate and unknown kinds', () => {
    const base = { linkedinText: '', frequency: 'weekly' as const };
    expect(meetingMissingKeys({ ...base, kinds: [] }, false)).toContain('kinds');
    expect(meetingMissingKeys({ ...base, kinds: MEETING_KIND_KEYS.slice(0, 4) }, false)).toContain('kinds');
    expect(meetingMissingKeys({ ...base, kinds: ['kickoff', 'kickoff'] }, false)).toContain('kinds');
    expect(meetingMissingKeys({ ...base, kinds: ['nope'] }, false)).toContain('kinds');
    expect(meetingMissingKeys({ ...base, kinds: ['kickoff'] }, false)).toEqual([]);
  });

  it('asksLinkedin false ignores the linkedin text; missing frequency is flagged', () => {
    expect(meetingMissingKeys({ linkedinText: 'garbage', frequency: 'daily', kinds: ['kickoff'] }, false)).toEqual([]);
    expect(meetingMissingKeys({ linkedinText: 'garbage', frequency: 'daily', kinds: ['kickoff'] }, true)).toEqual(['linkedin']);
    expect(meetingMissingKeys({ linkedinText: '', frequency: null, kinds: ['kickoff'] }, false)).toEqual(['frequency']);
  });
});

describe('draft', () => {
  it('round-trips', () => {
    expect(saveMeetingDraft('ev', ANSWERS)).toBe(true);
    expect(readMeetingDraft('ev')).toEqual(ANSWERS);
  });

  it('an expired draft reads null and is removed', () => {
    saveMeetingDraft('ev', ANSWERS, 1000);
    expect(readMeetingDraft('ev', 1000 + DRAFT_TTL_MS + 1)).toBeNull();
    expect(localStorage.getItem(draftKey('ev'))).toBeNull();
  });

  it('a hike draft under the same key is neither read nor removed', () => {
    const raw = JSON.stringify({ slug: 'ev', kind: 'hike', intent: 'register', answers: {}, savedAt: Date.now() });
    localStorage.setItem(draftKey('ev'), raw);
    expect(readMeetingDraft('ev')).toBeNull();
    expect(localStorage.getItem(draftKey('ev'))).toBe(raw);
  });

  it('readRegistrationDraft returns null for a meeting draft and leaves it', () => {
    saveMeetingDraft('ev', ANSWERS);
    expect(readRegistrationDraft('ev')).toBeNull();
    expect(readMeetingDraft('ev')).toEqual(ANSWERS);
  });
});

describe('MeetingRegistrationQuestions', () => {
  const onSubmit = vi.fn();
  const open = (over: Partial<Parameters<typeof MeetingRegistrationQuestions>[0]> = {}) =>
    render(<MeetingRegistrationQuestions open busy={false} asksLinkedin onCancel={vi.fn()} onSubmit={onSubmit} {...over} />);
  const submit = () => fireEvent.click(screen.getByTestId('meeting-registration-submit'));

  it('empty submit marks linkedin, frequency and kinds and does not submit', () => {
    open();
    submit();
    expect(screen.getByTestId('meeting-missing-linkedin')).toBeTruthy();
    expect(screen.getByTestId('meeting-missing-frequency')).toBeTruthy();
    expect(screen.getByTestId('meeting-missing-kinds')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('an invalid LinkedIn shows the linkedin message', () => {
    open();
    fireEvent.change(screen.getByTestId('meeting-linkedin'), { target: { value: 'https://evil.com/in/jane' } });
    fireEvent.click(screen.getByTestId('meeting-frequency-daily'));
    fireEvent.click(screen.getByTestId('meeting-kind-kickoff'));
    submit();
    expect(screen.getByTestId('meeting-missing-linkedin').textContent).toBe(MEETING_COPY.missing.linkedin);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('after 3 kinds the rest are disabled and the help says the max', () => {
    open();
    const [a, b, c, ...rest] = MEETING_KIND_KEYS;
    for (const k of [a, b, c]) fireEvent.click(screen.getByTestId(`meeting-kind-${k}`));
    for (const k of rest) expect((screen.getByTestId(`meeting-kind-${k}`) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId(`meeting-kind-${a}`) as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByTestId('meeting-kinds-help').textContent).toBe(MEETING_COPY.kindsFull);
  });

  it('a valid fill submits once with the normalized answers', () => {
    open();
    fireEvent.change(screen.getByTestId('meeting-linkedin'), { target: { value: 'http://www.linkedin.com/in/jane-doe/?utm=x' } });
    fireEvent.click(screen.getByTestId('meeting-frequency-weekly'));
    fireEvent.click(screen.getByTestId('meeting-kind-kickoff'));
    fireEvent.click(screen.getByTestId('meeting-kind-hiring'));
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ linkedin: 'https://www.linkedin.com/in/jane-doe', frequency: 'weekly', kinds: ['kickoff', 'hiring'] });
  });

  it('with asksLinkedin false there is no LinkedIn field and linkedin is null', () => {
    open({ asksLinkedin: false });
    expect(screen.queryByTestId('meeting-linkedin')).toBeNull();
    fireEvent.click(screen.getByTestId('meeting-frequency-monthly_or_less'));
    fireEvent.click(screen.getByTestId('meeting-kind-budget'));
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ linkedin: null, frequency: 'monthly_or_less', kinds: ['budget'] });
  });

  it('serverInvalid=kinds opens with the kinds message', () => {
    open({ asksLinkedin: false, serverInvalid: 'kinds' });
    expect(screen.getByTestId('meeting-missing-kinds').textContent).toBe(MEETING_COPY.missing.kinds);
  });
});

describe('registerWithMeetingAnswers', () => {
  const ev = { id: 'e1', slug: 'ev' };
  it('ok', async () => {
    rpc.mockResolvedValue({ data: 'ok', error: null, status: 200 });
    expect(await registerWithMeetingAnswers(ev, 'p1', ANSWERS)).toBe('ok');
    expect(rpc).toHaveBeenCalledWith('register_with_meeting_answers', { p_slug: 'ev', p_linkedin: ANSWERS.linkedin, p_frequency: 'weekly', p_kinds: ANSWERS.kinds });
  });
  it.each(['linkedin', 'kinds'] as const)('hint -> invalid %s', async (key) => {
    const hint = key === 'linkedin' ? 'linkedin_invalid' : 'kinds';
    rpc.mockResolvedValue({ data: null, error: { message: 'x', code: 'P0001', hint }, status: 400 });
    expect(await registerWithMeetingAnswers(ev, 'p1', ANSWERS)).toEqual({ invalid: key });
  });
  it('unknown string data is failed', async () => {
    rpc.mockResolvedValue({ data: 'weird', error: null, status: 200 });
    expect(await registerWithMeetingAnswers(ev, 'p1', ANSWERS)).toBe('failed');
  });
});

describe('places left', () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ profileId: `u${i}` }));
  it('no limit: no line', () => {
    expect(placesLeft(null, people(3), 'host')).toBeNull();
    const { container } = render(<PlainPlacesLeftLine limit={null} attendees={people(3)} hostId="host" />);
    expect(container.textContent).toBe('');
  });
  it('20 limit, 14 attendees plus the host: 6 of 20 places left', () => {
    render(<PlainPlacesLeftLine limit={20} attendees={[...people(14), { profileId: 'host' }]} hostId="host" />);
    expect(screen.getByTestId('plain-places-left').textContent).toBe('6 of 20 places left');
  });
  it('host is not counted', () => {
    expect(placesLeft(20, [{ profileId: 'host' }], 'host')).toBe(20);
  });
  it('full: no line', () => {
    const { container } = render(<PlainPlacesLeftLine limit={20} attendees={people(20)} hostId="host" />);
    expect(container.textContent).toBe('');
  });
  it('1 left is singular', () => {
    render(<PlainPlacesLeftLine limit={20} attendees={people(19)} hostId="host" />);
    expect(screen.getByTestId('plain-places-left').textContent).toBe('1 of 20 place left');
  });
});
