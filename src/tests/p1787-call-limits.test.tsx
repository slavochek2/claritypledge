/**
 * P1787: calls and event meetings last long enough.
 *  - the alone check of an event meeting (20 minutes alone, Stay, a countdown of 2 minutes since P1965; chat calls not covered)
 *  - the server's limits (latest _chat_call_limits migration) agree with the browser's constants
 */
import { PICK_MAX } from '@/app/pages/chat/group/group-copy';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { ALONE_ANSWER_MS, ALONE_ASK_MS } from '@/app/components/calls/alone-clock';
import { ROOM_CALL_MAX_MS, MEETING_BROWSER_LAG_MS } from '@/lib/calls/call-config';
import {
  MEETING_GRACE_AFTER_MS,
  MEETING_MAX_DURATION_MS,
  MEETING_OPEN_BEFORE_MS,
} from '@/app/prototypes/events/components/meeting-room-model';
import type { CallTile } from '@/lib/calls/use-call';

vi.mock('@/app/data/chat-calls', () => ({ stillHere: vi.fn(async () => true) }));

const me: CallTile = { identity: 'me', name: 'Me', isLocal: true, isSpeaking: false, micMuted: false, video: null };
const other: CallTile = { identity: 'o', name: 'Other', isLocal: false, isSpeaking: false, micMuted: false, video: null };

function setup(eventMeeting = true, stillHere = vi.fn(async (): Promise<boolean> => true)) {
  const leave = vi.fn(async () => {});
  const call = { status: 'in-call' as const, eventMeeting, tiles: [me] };
  const view = render(<AloneCheckDialog call={call} conversationId="conv-1" onLeave={leave} stillHereOverride={stillHere} />);
  const rerender = (tiles: CallTile[]) =>
    view.rerender(<AloneCheckDialog call={{ ...call, tiles }} conversationId="conv-1" onLeave={leave} stillHereOverride={stillHere} />);
  return { leave, stillHere, rerender };
}

const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('P1787: the alone check in an event meeting', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks after 20 minutes alone, counts down from 2:00, then leaves', async () => {
    const { leave } = setup();
    await advance(ALONE_ASK_MS - 1000);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(1000);
    expect(screen.getByText('Are you still there?')).toBeTruthy();
    expect(screen.getByText(/leave it in 2:00\./)).toBeTruthy();
    await advance(30_000);
    expect(screen.getByText(/leave it in 1:30\./)).toBeTruthy();
    expect(leave).not.toHaveBeenCalled();
    await advance(ALONE_ANSWER_MS - 30_000);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('Stay tells the server, keeps the call and asks again only after another 20 minutes', async () => {
    const { leave, stillHere } = setup();
    await advance(ALONE_ASK_MS);
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    expect(stillHere).toHaveBeenCalledWith('conv-1');
    await advance(0); // Stay closes once the server has it (P1787 review: a failed Stay must not close silently)
    await advance(ALONE_ANSWER_MS * 2);
    expect(leave).not.toHaveBeenCalled();
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(ALONE_ASK_MS - ALONE_ANSWER_MS * 2);
    expect(screen.getByTestId('alone-check')).toBeTruthy();
  });

  it('someone joining resets the clock, and closes a question already shown', async () => {
    const { leave, rerender } = setup();
    await advance(ALONE_ASK_MS - 60_000);
    rerender([me, other]);
    await advance(120_000);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    rerender([me]);
    await advance(ALONE_ASK_MS - 1000);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(1000);
    expect(screen.getByTestId('alone-check')).toBeTruthy();
    rerender([me, other]);
    await advance(ALONE_ANSWER_MS);
    expect(leave).not.toHaveBeenCalled();
  });

  it('tells the server when the alone stretch starts, so its 22 minutes never start before the 20 here', async () => {
    const { stillHere } = setup();
    await advance(0);
    expect(stillHere).toHaveBeenCalledTimes(1);
  });

  it('a Stay the server did not record keeps the question open and says so; a second Stay that lands closes it', async () => {
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    const { leave } = setup(true, stillHere);
    await advance(ALONE_ASK_MS);
    stillHere.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(0);
    expect(screen.getByTestId('alone-check')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/Press Stay again/);
    stillHere.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(0);
    expect(screen.getByTestId('alone-check')).toBeTruthy();
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(0);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    await advance(ALONE_ANSWER_MS);
    expect(leave).not.toHaveBeenCalled();
  });

  it('a Stay still on its way when the time runs out keeps the person in if it lands, and leaves if it fails', async () => {
    let answer: (ok: boolean) => void = () => {};
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    const { leave } = setup(true, stillHere);
    await advance(ALONE_ASK_MS);
    stillHere.mockImplementationOnce(() => new Promise<boolean>((r) => { answer = r; }));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(ALONE_ANSWER_MS);
    expect(leave).not.toHaveBeenCalled();
    await act(async () => answer(true));
    expect(screen.queryByTestId('alone-check')).toBeNull();
    expect(leave).not.toHaveBeenCalled();
    await advance(ALONE_ASK_MS - ALONE_ANSWER_MS); // the 20 minutes count from the press (P1965)
    stillHere.mockImplementationOnce(() => new Promise<boolean>((r) => { answer = r; }));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(ALONE_ANSWER_MS);
    await act(async () => answer(false));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('someone joining while a late Stay is on its way cancels it: a failure then does not remove the person', async () => {
    let fail: (e: Error) => void = () => {};
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    const { leave, rerender } = setup(true, stillHere);
    await advance(ALONE_ASK_MS);
    stillHere.mockImplementationOnce(() => new Promise<boolean>((_r, j) => { fail = j; }));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    expect(stillHere).toHaveBeenCalledTimes(2); // the start of the stretch, then one Stay for two clicks
    await advance(ALONE_ANSWER_MS);
    rerender([me, other]);
    await act(async () => fail(new Error('offline')));
    expect(leave).not.toHaveBeenCalled();
  });

  it('leaving the meeting screen while a late Stay is on its way: a failure afterwards does not call leave', async () => {
    let fail: (e: Error) => void = () => {};
    const leave = vi.fn(async () => {});
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    const view = render(<AloneCheckDialog call={{ status: 'in-call', eventMeeting: true, tiles: [me] }} conversationId="conv-1" onLeave={leave} stillHereOverride={stillHere} />);
    await advance(ALONE_ASK_MS);
    stillHere.mockImplementationOnce(() => new Promise<boolean>((_r, j) => { fail = j; }));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(ALONE_ANSWER_MS);
    view.unmount();
    await act(async () => fail(new Error('offline')));
    expect(leave).not.toHaveBeenCalled();
  });

  it('counts down to 0:01', async () => {
    setup();
    await advance(ALONE_ASK_MS);
    await advance(ALONE_ANSWER_MS - 1000);
    expect(screen.getByText(/leave it in 0:01\./)).toBeTruthy();
  });

  it('a chat call (not an event meeting) is never asked', async () => {
    const { leave } = setup(false);
    await advance(ALONE_ASK_MS * 3);
    expect(screen.queryByTestId('alone-check')).toBeNull();
    expect(leave).not.toHaveBeenCalled();
  });
});

/** The latest migration that defines _chat_call_limits(), and its SELECT row. */
function latestLimits(): string[] {
  const dir = resolve(process.cwd(), 'supabase/migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const withFn = files.filter((f) => readFileSync(resolve(dir, f), 'utf8').includes('FUNCTION public._chat_call_limits()'));
  expect(withFn.length).toBeGreaterThan(0);
  const sql = readFileSync(resolve(dir, withFn[withFn.length - 1] ?? ''), 'utf8');
  // P1892: the body now opens with a SQL comment. Comment lines are dropped, and the match is tied to this function's own
  // first dollar quote so that it can never read a later function's SELECT.
  const body = sql.slice(sql.indexOf('FUNCTION public._chat_call_limits()')).replace(/^\s*--.*$/gm, '');
  const m = body.match(/^[^$]*AS \$\$\s*SELECT ([\s\S]*?);\s*\$\$/);
  expect(m, 'the _chat_call_limits SELECT row').not.toBeNull();
  return (m?.[1] ?? '').split(',').map((x) => x.trim());
}
const minutes = (v: string | undefined) => {
  const m = (v ?? '').match(/^interval '(\d+) minutes'$/);
  expect(m, v).not.toBeNull();
  return Number(m?.[1]) * 60_000;
};

describe('P1787: server and browser limits do not drift', () => {
  // P1892: the two per-person share columns are gone, so the row has 12 columns. Order of _chat_call_limits():
  // 5 = call_minutes, 9 = event_open_before, 10 = event_grace_after, 11 = event_max_duration.
  it('the meeting window constants equal the latest migration', () => {
    const row = latestLimits();
    expect(row).toHaveLength(12);
    expect(minutes(row[9])).toBe(MEETING_OPEN_BEFORE_MS);
    expect(minutes(row[10])).toBe(MEETING_GRACE_AFTER_MS);
    expect(minutes(row[11])).toBe(MEETING_MAX_DURATION_MS);
  });

  it('a chat call: the browser limit is 5 minutes behind (after) the server end', () => {
    const row = latestLimits();
    expect(Number(row[5]) * 60_000 + MEETING_BROWSER_LAG_MS).toBe(ROOM_CALL_MAX_MS); // P1892: call_minutes moved to column 5
  });

  it('P1892: the people picker stops at what one Create or Add takes on the server', () => {
    const dir = resolve(process.cwd(), 'supabase/migrations');
    const last = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
      .map((f) => readFileSync(resolve(dir, f), 'utf8')).filter((sql) => sql.includes('FUNCTION public._circle_people_check(')).pop() ?? '';
    const max = /c_max\s+CONSTANT integer := (\d+)/.exec(last.slice(last.indexOf('FUNCTION public._circle_people_check(')))?.[1];
    expect(Number(max)).toBe(PICK_MAX);
  });

  it('the founder decisions: 180 minutes, open 45 minutes before', () => {
    expect(ROOM_CALL_MAX_MS).toBe(185 * 60_000);
    expect(MEETING_MAX_DURATION_MS).toBe(180 * 60_000);
    expect(MEETING_OPEN_BEFORE_MS).toBe(45 * 60_000);
  });
});
