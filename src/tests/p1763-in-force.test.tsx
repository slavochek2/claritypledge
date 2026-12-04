import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
import { MemoryRouter } from 'react-router-dom';
import { __listReturnCacheSize, writeListReturnCache } from '@/lib/list-return-cache';
import { decideReport, undoInForce } from '@/app/data/reports';
import { InForceSection as Section } from '@/app/components/report/in-force-section';

const InForceSection = (p: { version: number }) => <MemoryRouter><Section {...p} /></MemoryRouter>;

const lists = (undo: { error: unknown } = { error: null }) => {
  const gone = new Set<string>();
  rpc.mockImplementation((name: string) => {
    if (name === 'admin_list_removed') return Promise.resolve({ data: gone.has('s1') ? [] : [{ kind: 'story', item_id: 's1', removed_at: '2026-12-04T00:00:00Z' }], error: null });
    if (name === 'admin_list_restricted') return Promise.resolve({ data: gone.has('p1') ? [] : [{ profile_id: 'p1', restricted_at: '2026-12-04T00:00:00Z' }], error: null });
    if (!undo.error) gone.add(name === 'admin_restore_item' ? 's1' : 'p1');
    return Promise.resolve({ data: null, ...undo });
  });
};

describe('P1763 what is in force', () => {
  beforeEach(() => rpc.mockReset());

  it('lists both kinds and undoes each with its own call', async () => {
    lists();
    render(<InForceSection version={0} />);
    const buttons = await screen.findAllByRole('button', { name: 'Undo' });
    expect(buttons).toHaveLength(2);
    await userEvent.click(buttons[0]!);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_restore_item', { p_kind: 'story', p_item_id: 's1' }));
    await waitFor(() => expect(screen.getAllByTestId('in-force-row')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_unrestrict_person', { p_profile_id: 'p1' }));
    await waitFor(() => expect(screen.queryAllByTestId('in-force-row')).toHaveLength(0));
  });

  it.each([null, { code: '' }])('Back never shows the old list after a decision or an undo (error: %j)', async (error) => {
    rpc.mockResolvedValue({ data: null, error });
    for (const write of [
      () => decideReport('r1', 'removed'),
      () => undoInForce({ kind: 'story', id: 's1', since: '' }),
      () => undoInForce({ kind: 'restricted', id: 'p1', since: '' }),
    ]) {
      writeListReturnCache('p1763', 'feed', ['old words']);
      expect(__listReturnCacheSize()).toBe(1);
      await write();
      expect(__listReturnCacheSize()).toBe(0);
    }
  });

  it('keeps the row and says so when the server refuses', async () => {
    lists({ error: { code: '22023' } });
    render(<InForceSection version={0} />);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Undo' }))[0]!);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getAllByTestId('in-force-row')).toHaveLength(2);
  });

  it('a failed load is not shown as an empty list', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'x' } });
    render(<InForceSection version={0} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    lists();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByTestId('in-force-row')).toHaveLength(2);
  });

  it('links to the person or item', async () => {
    lists();
    render(<InForceSection version={0} />);
    expect(await screen.findByRole('link', { name: 's1' })).toHaveAttribute('href', '/story/s1');
    expect(screen.getByRole('link', { name: 'p1' })).toBeInTheDocument();
  });

  it('reads nothing while the tab is hidden, then once when it is back', async () => {
    lists();
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    render(<InForceSection version={0} />);
    expect(rpc).not.toHaveBeenCalled();
    vis.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findAllByTestId('in-force-row')).toHaveLength(2);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(rpc).toHaveBeenCalledTimes(2);
    vis.mockRestore();
  });

  it('a slow read that began before an undo does not bring the row back', async () => {
    lists();
    const { rerender } = render(<InForceSection version={0} />);
    await screen.findAllByTestId('in-force-row');
    const server = rpc.getMockImplementation()!;
    let release: (v: unknown) => void = () => {};
    let slow = true;
    rpc.mockImplementation((name: string, args?: unknown) => {
      if (name === 'admin_list_removed' && slow) {
        slow = false;
        return new Promise((r) => { release = r; });
      }
      return server(name, args);
    });
    rerender(<InForceSection version={1} />);
    await userEvent.click(screen.getAllByRole('button', { name: 'Undo' }).find((b) => b.closest('li')?.textContent?.includes('s1'))!);
    await waitFor(() => expect(screen.getAllByTestId('in-force-row')).toHaveLength(1));
    await act(async () => release({ data: [{ kind: 'story', item_id: 's1', removed_at: '2026-12-04T00:00:00Z' }], error: null }));
    expect(screen.getAllByTestId('in-force-row')).toHaveLength(1);
  });

  it('reads again after a decision', async () => {
    lists();
    const { rerender } = render(<InForceSection version={0} />);
    await screen.findAllByTestId('in-force-row');
    const before = rpc.mock.calls.length;
    rerender(<InForceSection version={1} />);
    await waitFor(() => expect(rpc.mock.calls.length).toBe(before + 2));
  });
});
