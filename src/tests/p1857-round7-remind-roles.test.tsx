/**
 * P1857 round 7, D99 (founder: "nobody knows what the bell is for … the whole point is making people aware to stay in their roles"): the
 * bell is "Remind roles". Anyone in the call reaches it while a round runs, the pair included, never while a request waits. For someone
 * outside the round with its panel closed it is on one line under the top bar with "See the round". Its hint names who is reminded;
 * a press rings the bell and rests 10 seconds, still shown; the reminder reaches the call's notices in three wordings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ListeningRound } from '@/app/data/call-listening-types';
import { RemindRolesButton } from '@/app/components/calls/room/RemindRolesButton';
import { remindableRound } from '@/app/components/calls/room/remind-roles';
import { REMIND_REST_MS, firstNameOf, remindHint, reminderLine, setRemindRest } from '@/app/components/calls/room/remind-roles';
import { roundLineRound } from '@/app/components/calls/room/round-line';
import { CallNoticeList } from '@/app/components/calls/room/CallNoticeList';
import { clearCallNotices, noticeMs } from '@/app/components/calls/room/call-notices';
import { useReminderNotice } from '@/app/components/calls/room/use-call-notice-sources';

/** The call's part that says it: the hook, and the list at the top that shows it (D113). */
function ReminderNotice({ game, userId }: { game: Parameters<typeof useReminderNotice>[0]; userId: string }) {
  useReminderNotice(game, userId);
  return <CallNoticeList onOpenChat={() => undefined} />;
}

const round = (over: Partial<ListeningRound> = {}): ListeningRound => ({
  id: 'r1', threadRootId: 'root1', speakerId: 'u1', listenerId: 'u2', starterId: 'u1', partnerId: 'u2', status: 'active', ringSeq: 0, lastRingBy: null,
  ...over,
} as ListeningRound);
const names = { u1: 'Ada Lovelace', u2: 'Ben Okri', u3: 'Cy Twombly' };
const nameOf = firstNameOf(names);

beforeEach(() => { setRemindRest(0); clearCallNotices(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('P1857 round 7, D99: who can remind, and when', () => {
  it('while a round runs, anyone; while it waits, or with no round, nobody', () => {
    expect(remindableRound({ activeRound: round() })).not.toBeNull();
    expect(remindableRound({ activeRound: round({ status: 'pending' }) })).toBeNull();
    expect(remindableRound({ activeRound: null })).toBeNull();
  });

  it('the line under the top bar: for someone outside the round, unless its panel is the one open', () => {
    const game = (activeThreadId: string | null) => ({ listening: { activeRound: round() } as never, activeThreadId });
    expect(roundLineRound(game(null), 'u3', false)).not.toBeNull();
    expect(roundLineRound(game('other-thread'), 'u3', true)).not.toBeNull();
    expect(roundLineRound(game('root1'), 'u3', true)).toBeNull();
    expect(roundLineRound(game(null), 'u1', false)).toBeNull();
    expect(roundLineRound(game(null), 'u2', false)).toBeNull();
    expect(roundLineRound({ listening: { activeRound: round({ status: 'pending' }) } as never, activeThreadId: null }, 'u3', false)).toBeNull();
  });
});

describe('P1857 round 7, D99: the words (draft)', () => {
  it('the hint names the two, or "you both" for the pair', () => {
    expect(remindHint(round(), 'u3', nameOf)).toBe('Remind Ada and Ben to stay in their roles');
    expect(remindHint(round(), 'u1', nameOf)).toBe('Remind you both to stay in your roles');
  });

  it('the notice: the presser, the pair and everyone else each read their own', () => {
    expect(reminderLine(round(), 'u3', 'u3', nameOf)).toBe('Reminder sent.');
    expect(reminderLine(round(), 'u3', 'u1', nameOf)).toBe('Cy reminds you both of your roles.');
    expect(reminderLine(round(), 'u1', 'u2', nameOf)).toBe('Ada reminds you both of your roles.');
    expect(reminderLine(round(), 'u1', 'u3', nameOf)).toBe('Ada reminds Ada and Ben of their roles.');
  });

  // D113: it no longer lasts only as long as the bell's mark on the picture; it has a call notice's own time.
  it('D113: the notice is read out (role status) and keeps its own time after the bell\'s mark is gone', () => {
    vi.useFakeTimers();
    const game = (ringingUserId: string | null) => ({ listening: { activeRound: round(), ringingUserId } as never, authorNames: names });
    const { rerender } = render(<ReminderNotice game={game(null)} userId="u1" />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    rerender(<ReminderNotice game={game('u3')} userId="u1" />);
    expect(screen.getByRole('status')).toHaveTextContent('Cy reminds you both of your roles.');
    rerender(<ReminderNotice game={game(null)} userId="u1" />);
    act(() => { vi.advanceTimersByTime(noticeMs('Cy reminds you both of your roles.') - 100); });
    expect(screen.getByTestId('listening-reminder-notice')).toHaveTextContent('Cy reminds you both of your roles.');
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.queryByTestId('listening-reminder-notice')).toBeNull();
  });
});

describe('P1857 round 7, D99: the button', () => {
  it('rings the bell, then rests 10 seconds, still shown and focusable', () => {
    vi.useFakeTimers();
    const ring = vi.fn().mockResolvedValue(undefined);
    render(<RemindRolesButton game={{ ring }} round={round()} viewerId="u1" authorNames={names} />);
    const button = screen.getByTestId('remind-roles');
    expect(button).toHaveTextContent('Remind roles');
    fireEvent.click(button);
    expect(ring).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    fireEvent.click(button);
    expect(ring).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(REMIND_REST_MS + 50); });
    expect(button).not.toHaveAttribute('aria-disabled');
    fireEvent.click(button);
    expect(ring).toHaveBeenCalledTimes(2);
  });

  it('D120: in the round\'s header it is blue text without a border; on the line under the top bar it keeps its border', () => {
    const ring = vi.fn().mockResolvedValue(undefined);
    render(<><RemindRolesButton game={{ ring }} round={round()} viewerId="u1" authorNames={names} quiet /><RemindRolesButton game={{ ring }} round={round()} viewerId="u3" authorNames={names} iconBelowLg /></>);
    const [header, line] = screen.getAllByTestId('remind-roles').map((b) => b.className.split(' '));
    expect(header).toContain('text-blue-700');
    expect(header!.filter((c) => c === 'border' || /^bg-/.test(c))).toEqual([]);
    expect(header).toContain('h-10'); // still 40 px to tap
    expect(line).toContain('border');
  });

  it('one rest for every place the button stands', () => {
    const ring = vi.fn().mockResolvedValue(undefined);
    render(<><RemindRolesButton game={{ ring }} round={round()} viewerId="u3" authorNames={names} /><RemindRolesButton game={{ ring }} round={round()} viewerId="u3" authorNames={names} /></>);
    const [a, b] = screen.getAllByTestId('remind-roles');
    fireEvent.click(a!);
    expect(b).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(b!);
    expect(ring).toHaveBeenCalledTimes(1);
  });
});
