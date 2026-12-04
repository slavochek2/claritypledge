/**
 * @file p1763-report-pages.test.tsx
 * @description P1763: "Your reports" in Settings and the founder-only /admin/reports page.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';

const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const authState = { user: { id: 'user-id-1234' } as { id: string } | null, isLoading: false };
vi.mock('@/auth', () => ({ useAuth: () => authState }));

const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (name: string, args?: unknown) =>
  // The list of what is in force has its own tests (p1763-in-force.test.tsx).
  name === 'admin_list_removed' || name === 'admin_list_restricted' ? Promise.resolve({ data: [], error: null }) : rpc(name, args) } }));
vi.mock('@/app/pages/not-found-page', () => ({ NotFoundPage: () => <div>NOT FOUND</div> }));
const stopSessionRecording = vi.fn();
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: () => stopSessionRecording() } }));
vi.mock('@/components/ui/clarity-loader', () => ({ ClarityPageLoader: () => <div>LOADING</div> }));

import { YourReportsSection } from '@/app/components/report/your-reports-section';
import { AdminReportsPage } from '@/app/pages/admin-reports-page';
import { daysLeftOf, itemPathOf, sortAdminReports, type AdminReport } from '@/app/data/reports';

const NOW = Date.now();
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000 - 1000).toISOString();

describe('P1763 helpers', () => {
  it('daysLeftOf counts down from 7 and stops at 0', () => {
    expect(daysLeftOf(daysAgo(0), NOW)).toBe(7);
    expect(daysLeftOf(daysAgo(3), NOW)).toBe(4);
    expect(daysLeftOf(daysAgo(20), NOW)).toBe(0);
    expect(daysLeftOf(new Date(NOW + 5000).toISOString(), NOW)).toBe(7);
    expect(daysLeftOf('', NOW)).toBe(0);
  });
  it('itemPathOf links profile, story and point', () => {
    expect(itemPathOf('story', 'abc')).toBe('/story/abc');
    expect(itemPathOf('point', 'abc')).toBe('/point/abc');
    expect(itemPathOf('chat_message', 'abc')).toBeNull();
    expect(itemPathOf('profile', 'abc')).toBe('/p/abc');
    expect(itemPathOf('story', null)).toBeNull();
  });
  it('sortAdminReports puts the oldest open first', () => {
    const r = (id: string, status: AdminReport['status'], createdAt: string) => ({ id, status, createdAt }) as AdminReport;
    const ids = sortAdminReports([r('d', 'removed', daysAgo(9)), r('new', 'open', daysAgo(1)), r('old', 'open', daysAgo(5))]).map((x) => x.id);
    expect(ids).toEqual(['old', 'new', 'd']);
  });
});

const MINE = [
  { reference: 'AAAA111111', reason: 'spam', created_at: '2026-12-01T10:00:00Z', status: 'removed' },
  { reference: 'BBBB222222', reason: 'harassment', created_at: '2026-12-02T10:00:00Z', status: 'open' },
];

describe('P1763 Your reports (Settings)', () => {
  beforeEach(() => {
    rpc.mockReset();
    localStorage.clear();
    authState.user = { id: 'user-id-1234' };
  });

  it('loads nothing until opened', async () => {
    rpc.mockResolvedValue({ data: MINE, error: null });
    render(<YourReportsSection userId="user-id-1234" />);
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    expect(await screen.findByText(/AAAA111111/)).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('my_reports', undefined);
  });

  it('shows reference, reason label, date and status', async () => {
    rpc.mockResolvedValue({ data: MINE, error: null });
    render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    const rows = await screen.findAllByTestId('my-report-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText(/AAAA111111/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Spam or scam')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Reviewed: removed')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Waiting for review')).toBeInTheDocument();
  });

  it('empty state', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    expect(await screen.findByText('You have not sent any reports.')).toBeInTheDocument();
  });

  it('error state with a retry that loads again', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '500' } });
    render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your reports');
    rpc.mockResolvedValueOnce({ data: MINE, error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/AAAA111111/)).toBeInTheDocument();
  });

  it('a dot on a decision not seen before, gone on the next open, per account', async () => {
    rpc.mockResolvedValue({ data: MINE, error: null });
    const first = render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    // Only the decided one gets a dot; the open one has no decision yet.
    expect(screen.getAllByLabelText('New decision')).toHaveLength(1);
    first.unmount();

    render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    expect(screen.queryByLabelText('New decision')).toBeNull();
  });

  it('seen state is per account', async () => {
    rpc.mockResolvedValue({ data: MINE, error: null });
    const a = render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    a.unmount();
    render(<YourReportsSection userId="user-id-5678" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    expect(screen.getAllByLabelText('New decision')).toHaveLength(1);
  });

  it('a decision that changes after being seen shows the dot again', async () => {
    rpc.mockResolvedValue({ data: [{ ...MINE[1], status: 'no_action' }], error: null });
    const a = render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    a.unmount();
    rpc.mockResolvedValue({ data: [{ ...MINE[1], status: 'removed' }], error: null });
    render(<YourReportsSection userId="user-id-1234" />);
    fireEvent.click(screen.getByRole('button', { name: 'Show my reports' }));
    await screen.findAllByTestId('my-report-row');
    expect(screen.getAllByLabelText('New decision')).toHaveLength(1);
  });
});

const rrow = (o: Partial<Record<string, unknown>>) => ({
  id: 'id', reference: 'REF0000001', reporter_id: 'user-id-1', reported_id: 'user-id-2', kind: 'story',
  item_id: 'item-1', reason: 'spam', note: null, copy: null, copy_cut: false, status: 'open',
  created_at: daysAgo(1), decided_at: null, ...o,
});

describe('P1763 /admin/reports', () => {
  beforeEach(() => {
    rpc.mockReset();
    stopSessionRecording.mockReset();
    authState.user = { id: 'user-id-1234' };
    authState.isLoading = false;
  });

  it('signed out: not-found and no RPC', async () => {
    authState.user = null;
    render(<AdminReportsPage />);
    expect(await screen.findByText('NOT FOUND')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('any error: ordinary not-found page', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    render(<AdminReportsPage />);
    expect(await screen.findByText('NOT FOUND')).toBeInTheDocument();
  });

  it('stops session recording', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    render(<AdminReportsPage />);
    await screen.findByText('No reports.');
    expect(stopSessionRecording).toHaveBeenCalled();
  });

  it('lists oldest open first with kind, reason, note, copy, days left and the by-hand note', async () => {
    rpc.mockResolvedValue({
      data: [
        rrow({ id: 'new', reference: 'NEWNEWNEW1', created_at: daysAgo(1) }),
        rrow({ id: 'old', reference: 'OLDOLDOLD1', created_at: daysAgo(5), kind: 'chat_message', note: 'a note', copy: 'copied words', copy_cut: true }),
      ],
      error: null,
    });
    render(<AdminReportsPage />);
    const rows = await screen.findAllByTestId('admin-report-row');
    expect(within(rows[0]!).getByText(/OLDOLDOLD1/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Chat message')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('Spam or scam')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('a note')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('copied words')).toBeInTheDocument();
    expect(within(rows[0]!).getByText(/cut/)).toBeInTheDocument();
    expect(within(rows[0]!).getByText('2 of 7 days left')).toBeInTheDocument();
    expect(screen.getByText(/take effect when you press them/)).toBeInTheDocument();
  });

  it('renders note and copy as plain text, never markup', async () => {
    rpc.mockResolvedValue({ data: [rrow({ note: '<img src=x onerror=alert(1)>', copy: '<b>bold</b>' })], error: null });
    const { container } = render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('<b>bold</b>')).toBeInTheDocument();
  });

  it('links only where an in-app route exists', async () => {
    rpc.mockResolvedValue({
      data: [
        rrow({ id: 's', kind: 'story', item_id: 's1', created_at: daysAgo(4) }),
        rrow({ id: 'p', kind: 'point', item_id: 'p1', created_at: daysAgo(3) }),
        rrow({ id: 'c', kind: 'chat_message', item_id: 'c1', created_at: daysAgo(2) }),
        rrow({ id: 'u', kind: 'profile', item_id: 'u1', created_at: daysAgo(1) }),
      ],
      error: null,
    });
    render(<AdminReportsPage />);
    const rows = await screen.findAllByTestId('admin-report-row');
    expect(within(rows[0]!).getByRole('link')).toHaveAttribute('href', '/story/s1');
    expect(within(rows[1]!).getByRole('link')).toHaveAttribute('href', '/point/p1');
    expect(within(rows[2]!).queryAllByRole('link')).toHaveLength(0);
    expect(within(rows[3]!).getByRole('link')).toHaveAttribute('href', '/p/u1');
  });

  it('decides with each of the three outcomes', async () => {
    for (const [label, status] of [['No action', 'no_action'], ['Restrict', 'restricted'], ['Remove', 'removed']] as const) {
      rpc.mockReset();
      rpc.mockImplementation((name: string) =>
        Promise.resolve(name === 'admin_list_reports' ? { data: [rrow({ id: 'r1' })], error: null } : { data: null, error: null }));
      const { unmount } = render(<AdminReportsPage />);
      await screen.findAllByTestId('admin-report-row');
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_decide_report', { p_id: 'r1', p_status: status }));
      unmount();
    }
  });

  it('after a decision the row shows it and offers undo, which reopens', async () => {
    let status = 'open';
    rpc.mockImplementation((name: string, args?: { p_status?: string }) => {
      if (name === 'admin_decide_report') { status = args!.p_status!; return Promise.resolve({ data: null, error: null }); }
      return Promise.resolve({ data: [rrow({ id: 'r1', status })], error: null });
    });
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const undo = await screen.findByRole('button', { name: 'Undo (reopen)' });
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.click(undo);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_decide_report', { p_id: 'r1', p_status: 'open' }));
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('a failed decision keeps the report open and says so', async () => {
    rpc.mockImplementation((name: string) =>
      Promise.resolve(name === 'admin_decide_report' ? { data: null, error: { code: '42501' } } : { data: [rrow({ id: 'r1' })], error: null }));
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm');
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('a decision that was saved but not answered is shown as saved', async () => {
    let status = 'open';
    rpc.mockImplementation((name: string) => {
      if (name === 'admin_decide_report') { status = 'removed'; return Promise.resolve({ data: null, error: { code: '' } }); }
      return Promise.resolve({ data: [rrow({ id: 'r1', status })], error: null });
    });
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByRole('button', { name: 'Undo (reopen)' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a late re-read after sign-out shows nothing', async () => {
    let release: (v: unknown) => void = () => {};
    let lists = 0;
    rpc.mockImplementation((name: string) => {
      if (name === 'admin_decide_report') return Promise.resolve({ data: null, error: { code: '' } });
      lists += 1;
      return lists === 1 ? Promise.resolve({ data: [rrow({ id: 'r1', copy: 'private words' })], error: null }) : new Promise((r) => { release = r; });
    });
    const { rerender } = render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(lists).toBe(2));
    authState.user = null as never;
    rerender(<AdminReportsPage />);
    await screen.findByText('NOT FOUND');
    release({ data: [rrow({ id: 'r1', copy: 'private words' })], error: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('private words')).toBeNull();
    expect(screen.getByText('NOT FOUND')).toBeInTheDocument();
  });

  it('a hidden tab does not re-read until it is back', async () => {
    let lists = 0;
    rpc.mockImplementation((name: string) => {
      if (name === 'admin_decide_report') return Promise.resolve({ data: null, error: { code: '' } });
      lists += 1;
      return Promise.resolve({ data: [rrow({ id: 'r1' })], error: null });
    });
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(lists).toBe(1);
    vis.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(lists).toBe(2);
    vis.mockRestore();
  });

  it('opened in a hidden tab it reads nothing until shown', async () => {
    rpc.mockResolvedValue({ data: [rrow({ id: 'r1' })], error: null });
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    render(<AdminReportsPage />);
    expect(rpc).not.toHaveBeenCalled();
    vis.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    await screen.findAllByTestId('admin-report-row');
    expect(rpc).toHaveBeenCalledTimes(1);
    vis.mockRestore();
  });

  it('offers no Restrict when nobody owns the item', async () => {
    rpc.mockResolvedValue({ data: [rrow({ reported_id: null })], error: null });
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    expect(screen.queryByRole('button', { name: 'Restrict' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('already_gone has no decision buttons', async () => {
    rpc.mockResolvedValue({ data: [rrow({ status: 'already_gone' })], error: null });
    render(<AdminReportsPage />);
    await screen.findAllByTestId('admin-report-row');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo (reopen)' })).toBeNull();
  });
});
