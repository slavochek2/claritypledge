/**
 * @file p1892-host-hours-notice.test.tsx
 * @description P1892: the host is told once per call how much of the month is left (useHostHoursNotice), in the call's own
 * notice with the way to Usage.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CallStatus, HostHoursLeft } from '@/lib/calls/call-config';

import { CallNoticeCard } from '@/app/components/calls/room/CallNoticeCard';
import { MAX_NOTICES, clearCallNotices, sayInCall, useCallNotices } from '@/app/components/calls/room/call-notices';
import { __resetHoursToldForTests, useHostHoursNotice } from '@/app/components/calls/room/use-host-hours-notice';

interface Props { status?: CallStatus; left: HostHoursLeft | null }

function Notices({ status = 'in-call', left }: Props) {
  useHostHoursNotice({ status, hostHoursLeft: left });
  return <>{useCallNotices().map((n) => <CallNoticeCard key={n.id} notice={n} onOpenChat={() => undefined} />)}</>;
}
const tree = (props: Props) => <MemoryRouter><Notices {...props} /></MemoryRouter>;
const A = { callId: 'call-a', minutes: 30 };
const TOLD = 'About 30 minutes left this month. You can finish this call even if it runs longer.';
const notices = () => screen.queryAllByTestId('call-hours-notice');
const words = () => notices().map((n) => n.querySelector('p')?.textContent);
const setVisibility = (v: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  localStorage.clear();
  __resetHoursToldForTests();
  clearCallNotices();
  setVisibility('visible');
});
afterEach(() => {
  cleanup();
  clearCallNotices();
  setVisibility('visible');
});

describe('the host hours notice', () => {
  it('is said once, with the link to Usage; following it closes it', () => {
    render(tree({ left: A }));
    expect(notices()).toHaveLength(1);
    expect(words()[0]).toBe(TOLD);
    expect(notices()[0].getAttribute('role')).toBe('status'); // said to a screen reader
    const link = screen.getByRole('link', { name: 'See usage' });
    expect(link.getAttribute('href')).toBe('/settings/usage');
    fireEvent.click(link);
    expect(notices()).toHaveLength(0);
  });

  it('a second pass for the same call says nothing more, shown or read', () => {
    const view = render(tree({ left: A }));
    view.rerender(tree({ left: { callId: 'call-a', minutes: 20 } }));
    expect(words()).toEqual([TOLD]); // not reworded either
    act(() => clearCallNotices());
    view.rerender(tree({ left: { callId: 'call-a', minutes: 10 } }));
    expect(notices()).toHaveLength(0);
  });

  it('is not said again after the call screen goes and comes back', () => {
    const view = render(tree({ left: A }));
    expect(notices()).toHaveLength(1);
    view.unmount();
    act(() => clearCallNotices());
    render(tree({ left: A }));
    expect(notices()).toHaveLength(0);
  });

  it('is not said again after a reload: the page memory is gone, the stored call stays', () => {
    const view = render(tree({ left: A }));
    expect(notices()).toHaveLength(1);
    view.unmount();
    act(() => clearCallNotices());
    __resetHoursToldForTests();
    render(tree({ left: A }));
    expect(notices()).toHaveLength(0);
  });

  it('is said again for another call', () => {
    const view = render(tree({ left: A }));
    act(() => clearCallNotices());
    view.rerender(tree({ left: { callId: 'call-b', minutes: 45 } }));
    expect(words()).toEqual(['About 45 minutes left this month. You can finish this call even if it runs longer.']);
  });

  it('says nothing when the pass said nothing of hours', () => {
    render(tree({ left: null }));
    expect(notices()).toHaveLength(0);
  });

  it.each(['joining', 'reconnecting', 'failed', 'idle'] as const)('says nothing while the call is %s, and does once in it', (status) => {
    const view = render(tree({ status, left: A }));
    expect(notices()).toHaveLength(0);
    view.rerender(tree({ status: 'in-call', left: A }));
    expect(notices()).toHaveLength(1);
  });

  it('people joining do not push it out: it is said only once, so the oldest of the others goes', () => {
    render(tree({ left: A }));
    for (let i = 0; i < MAX_NOTICES + 1; i++) act(() => sayInCall({ id: `joined-${i}`, kind: 'people', text: `P${i} joined` }));
    expect(words()).toEqual([TOLD]);
    expect(screen.queryByText('P1 joined')).toBeNull();
    expect(screen.getByText('P2 joined')).toBeTruthy();
    expect(screen.getByText(`P${MAX_NOTICES} joined`)).toBeTruthy();
  });

  it('one at a time: another call\'s takes its place, so newer notices always find room', () => {
    for (const id of ['a', 'b', 'c', 'd']) act(() => sayInCall({ id: `hours:${id}`, kind: 'hours', text: id }));
    render(tree({ left: null }));
    expect(words()).toEqual(['d']);
    act(() => sayInCall({ id: 'joined', kind: 'people', text: 'P joined' }));
    expect(screen.getByText('P joined')).toBeTruthy();
  });

  it('waits for the page to be shown', () => {
    setVisibility('hidden');
    render(tree({ left: A }));
    expect(notices()).toHaveLength(0);
    act(() => setVisibility('visible'));
    expect(notices()).toHaveLength(1);
  });
});
