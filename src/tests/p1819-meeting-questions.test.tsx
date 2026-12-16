// @vitest-environment jsdom
/**
 * P1819 registration questions: the meeting-kind model and its server allowlist, the signed-out draft, the form,
 * the register RPC wrapper and the plain "places left" line.
 */
import { readdirSync, readFileSync } from 'node:fs';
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
  addOwnMeeting, cleanOwnMeeting, FORM_MEETING_KINDS, HIGH_STAKES_FREQUENCIES, MAX_OWN_MEETINGS, meetingsFit,
  MEETING_KIND_KEYS, MEETING_KINDS, MEETING_KIND_GROUPS, isLinkedinProfileUrl, meetingMissingKeys, normalizeLinkedinUrl,
} from '@/app/data/meeting-question-model';
import { readMeetingDraft, saveMeetingDraft } from '@/app/data/meeting-draft';
import { DRAFT_TTL_MS, draftKey, readRegistrationDraft } from '@/app/data/registration-draft';
import { registerWithMeetingAnswers } from '@/app/data/meeting-registration';
import { MeetingRegistrationQuestions, MEETING_COPY } from '@/app/prototypes/events/components/MeetingRegistrationQuestions';
import { PlainPlacesLeftLine, placesLeft } from '@/app/prototypes/events/components/PlainPlacesLeftLine';

const ANSWERS = { linkedin: 'https://www.linkedin.com/in/jane-doe', frequency: 'hs_weekly' as const, kinds: ['kickoff', 'hiring'], own: ['Board prep'] };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  guardSeatWrite.mockResolvedValue(true);
});

describe('model', () => {
  it('has the catalogue\'s 23 keys plus the form\'s own two, and no "Another meeting"', () => {
    expect(MEETING_KINDS).toHaveLength(23);
    expect(new Set(MEETING_KIND_KEYS)).toEqual(new Set([...MEETING_KINDS.map((k) => k.key), 'strategy', 'partnership']));
    expect(MEETING_KIND_KEYS).toHaveLength(25);
    expect(MEETING_KINDS.some((k) => /another meeting/i.test(k.label))).toBe(false);
    expect(MEETING_KIND_GROUPS.length).toBeGreaterThan(0);
  });

  it('keys equal the server allowlist in the latest migration that defines it', () => {
    const dir = resolve(process.cwd(), 'supabase/migrations');
    const sql = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(resolve(dir, f), 'utf8'))
      .filter((t) => /CREATE OR REPLACE FUNCTION public\._meeting_kind_keys\(/.test(t)).at(-1) ?? '';
    const body = /SELECT ARRAY\[([\s\S]*?)\]::text\[\]/.exec(sql)?.[1] ?? '';
    const server = [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(server.length).toBe(25);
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

  it('the form offers nine meetings; the budget is the only one from the shareholder and board group', () => {
    expect(FORM_MEETING_KINDS).toHaveLength(9);
    expect(FORM_MEETING_KINDS.every((k) => MEETING_KIND_KEYS.includes(k.key))).toBe(true);
    const board = MEETING_KIND_GROUPS.find((g) => /board/i.test(g.group))?.kinds.map((k) => k.key) ?? [];
    expect(board.length).toBeGreaterThan(0);
    expect(FORM_MEETING_KINDS.map((k) => k.key).filter((k) => board.includes(k))).toEqual(['budget']);
  });

  it('the frequency values equal the ones the server accepts', () => {
    const dir = resolve(process.cwd(), 'supabase/migrations');
    const file = readdirSync(dir).filter((f) => f.includes('_p1858_')).sort()[0];
    const sql = readFileSync(resolve(dir, file ?? 'missing'), 'utf8');
    const server = new Set([...sql.matchAll(/'(hs_[a-z_]+)'/g)].map((m) => m[1]));
    expect(server).toEqual(new Set(HIGH_STAKES_FREQUENCIES.map((f) => f.value)));
  });

  it('meetingMissingKeys: none, duplicate and unknown meetings are flagged; own alone is enough; no limit of three', () => {
    const base = { linkedinText: '', frequency: 'hs_weekly' as const, own: [] as string[] };
    expect(meetingMissingKeys({ ...base, kinds: [] }, false)).toEqual(['kinds']);
    expect(meetingMissingKeys({ ...base, kinds: ['kickoff', 'kickoff'] }, false)).toEqual(['kinds']);
    expect(meetingMissingKeys({ ...base, kinds: ['nope'] }, false)).toEqual(['kinds']);
    expect(meetingMissingKeys({ ...base, kinds: [], own: ['Board prep'] }, false)).toEqual([]);
    expect(meetingMissingKeys({ ...base, kinds: FORM_MEETING_KINDS.map((k) => k.key) }, false)).toEqual([]);
  });

  it('never needs no meeting; LinkedIn is judged only when asked; the order is the form order', () => {
    expect(meetingMissingKeys({ linkedinText: 'garbage', frequency: 'hs_never', kinds: [], own: [] }, false)).toEqual([]);
    expect(meetingMissingKeys({ linkedinText: 'garbage', frequency: 'hs_never', kinds: [], own: [] }, true)).toEqual(['linkedin']);
    expect(meetingMissingKeys({ linkedinText: '', frequency: null, kinds: [], own: [] }, true)).toEqual(['frequency', 'kinds', 'linkedin']);
    expect(meetingsFit('hs_never', ['hiring'], [])).toBe(false);
  });

  it('own meetings are cleaned, deduplicated, matched to an offered one and stop at five', () => {
    expect(cleanOwnMeeting('  Board \n prep ')).toBe('Board prep');
    expect(cleanOwnMeeting('x'.repeat(80))).toHaveLength(60);
    expect(cleanOwnMeeting('\u200B')).toBe('');
    expect(cleanOwnMeeting('取締役会')).toBe('取締役会');
    const none = { kinds: [], own: [] };
    expect(addOwnMeeting(none, '   ')).toEqual(none);
    expect(addOwnMeeting(none, 'hiring')).toEqual({ kinds: ['hiring'], own: [] });
    expect(addOwnMeeting({ kinds: [], own: ['Board prep'] }, 'board PREP').own).toEqual(['Board prep']);
    const full = { kinds: [], own: ['a', 'b', 'c', 'd', 'e'] };
    expect(full.own).toHaveLength(MAX_OWN_MEETINGS);
    expect(addOwnMeeting(full, 'f')).toEqual(full);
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

  it('a draft from the earlier form is not used as an answer to the new question', () => {
    const answers = { linkedin: null, frequency: 'weekly', kinds: ['hiring'] };
    localStorage.setItem(draftKey('ev'), JSON.stringify({ slug: 'ev', kind: 'meeting', intent: 'register', answers, savedAt: Date.now() }));
    expect(readMeetingDraft('ev')).toBeNull();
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
    fireEvent.click(screen.getByTestId('meeting-frequency-hs_daily'));
    fireEvent.click(screen.getByTestId('meeting-kind-kickoff'));
    submit();
    expect(screen.getByTestId('meeting-missing-linkedin').textContent).toBe(MEETING_COPY.missing.linkedin);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  const click = (id: string) => fireEvent.click(screen.getByTestId(id));
  const typeOwn = (text: string) => { click('meeting-add-own'); fireEvent.change(screen.getByTestId('meeting-own-input'), { target: { value: text } }); };

  it('a valid fill submits once with the normalized answers, more than three meetings included', () => {
    open();
    fireEvent.change(screen.getByTestId('meeting-linkedin'), { target: { value: 'http://www.linkedin.com/in/jane-doe/?utm=x' } });
    click('meeting-frequency-hs_weekly');
    for (const k of ['kickoff', 'hiring', 'firing', 'strategy']) click(`meeting-kind-${k}`);
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      linkedin: 'https://www.linkedin.com/in/jane-doe', frequency: 'hs_weekly', kinds: ['kickoff', 'hiring', 'firing', 'strategy'], own: [],
    });
  });

  it('add your own: Enter adds it selected, tapping it takes it out', () => {
    open({ asksLinkedin: false });
    typeOwn('Board prep');
    fireEvent.keyDown(screen.getByTestId('meeting-own-input'), { key: 'Enter' });
    expect(screen.queryByTestId('meeting-own-input')).toBeNull();
    expect(screen.getByText('Board prep')).toBeTruthy();
    expect((screen.getByTestId('meeting-own') as HTMLInputElement).checked).toBe(true);
    click('meeting-own');
    expect(screen.queryByText('Board prep')).toBeNull();
  });

  it('text left in the own field is sent', () => {
    open({ asksLinkedin: false });
    click('meeting-frequency-hs_monthly');
    typeOwn('Investor update');
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ linkedin: null, frequency: 'hs_monthly', kinds: [], own: ['Investor update'] });
  });

  it('Never hides the meetings and sends none, also after some were chosen', () => {
    open({ asksLinkedin: false });
    click('meeting-kind-hiring');
    click('meeting-frequency-hs_never');
    expect(screen.queryByTestId('meeting-kind-hiring')).toBeNull();
    submit();
    expect(onSubmit).toHaveBeenCalledWith({ linkedin: null, frequency: 'hs_never', kinds: [], own: [] });
  });

  it('Never closes an open own field and keeps its text for a change of mind', () => {
    open({ asksLinkedin: false });
    typeOwn('Board prep');
    click('meeting-frequency-hs_never');
    click('meeting-frequency-hs_weekly');
    expect(screen.queryByTestId('meeting-own-input')).toBeNull();
    expect(screen.getByText('Board prep')).toBeTruthy();
  });

  it('after the fifth own meeting the focus goes to it, since the add button is gone', async () => {
    open({ asksLinkedin: false });
    for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) { typeOwn(name); click('meeting-own-add'); }
    expect(screen.queryByTestId('meeting-add-own')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getAllByTestId('meeting-own')[4]));
    fireEvent.click(screen.getAllByTestId('meeting-own')[0] as HTMLElement);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('meeting-add-own')));
  });

  it('the LinkedIn line shows only when the field is hidden, and nothing claims an answer is private', () => {
    const { unmount } = open();
    expect(screen.getByTestId('meeting-privacy-line').textContent).toBe('Your name will show on the event page.');
    expect(document.body.textContent).not.toMatch(/only the host|other people/i);
    unmount();
    open({ asksLinkedin: false });
    expect(screen.queryByTestId('meeting-linkedin')).toBeNull();
    expect(screen.getByTestId('meeting-privacy-line').textContent).toContain(MEETING_COPY.linkedinOnFile);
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
    expect(rpc).toHaveBeenCalledWith('register_with_meeting_answers', { p_slug: 'ev', p_linkedin: ANSWERS.linkedin, p_frequency: 'hs_weekly', p_kinds: ANSWERS.kinds, p_own_meetings: ['Board prep'] });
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
