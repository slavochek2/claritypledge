/**
 * P1810: the mute menu item, the visit ping's throttle, and the mute writes.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu';

const h = vi.hoisted(() => {
  const state = { rpcError: null as unknown, session: { user: { id: 'me' } } as unknown };
  const insert = vi.fn(async (_row: unknown): Promise<{ error: unknown }> => ({ error: null }));
  const eq2 = vi.fn(async (_c: string, _v: string): Promise<{ error: unknown }> => ({ error: null }));
  const eq1 = vi.fn((_c: string, _v: string) => ({ eq: eq2 }));
  const del = vi.fn(() => ({ eq: eq1 }));
  const rpc = vi.fn(async () => ({ error: state.rpcError }));
  const from = vi.fn(() => ({ insert, delete: del }));
  const getSession = vi.fn(async () => ({ data: { session: state.session } }));
  return { state, insert, eq1, eq2, del, rpc, from, getSession };
});
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc, from: h.from, auth: { getSession: h.getSession } } }));

import { MuteAlertsMenuItem } from '@/app/pages/chat/MuteAlertsMenuItem';
import { noteClarityVisit, setChatAlertsMuted, VISIT_PING_INTERVAL_MS } from '@/app/data/message-alerts';

function renderItem(kind: 'group' | 'mirror', muted: boolean, onSelect = vi.fn()) {
  render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <MuteAlertsMenuItem chat={{ kind }} muted={muted} onSelect={onSelect} />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  return onSelect;
}

describe('MuteAlertsMenuItem', () => {
  it('offers Mute alerts and calls onSelect', () => {
    const onSelect = renderItem('group', false);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mute alerts' }));
    expect(onSelect).toHaveBeenCalled();
  });
  it('offers Unmute alerts when muted', () => {
    renderItem('group', true);
    expect(screen.getByRole('menuitem', { name: 'Unmute alerts' })).toBeInTheDocument();
  });
  it('renders nothing for the mirror chat', () => {
    renderItem('mirror', false);
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });
});

describe('noteClarityVisit', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    localStorage.clear();
    h.rpc.mockClear();
    h.state.rpcError = null;
    h.state.session = { user: { id: 'me' } };
  });
  afterEach(() => vi.useRealTimers());

  it('throttles to one call per 10 minutes', async () => {
    await noteClarityVisit();
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + VISIT_PING_INTERVAL_MS + 1000);
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });
  it('does nothing when signed out', async () => {
    h.state.session = null;
    await noteClarityVisit();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('never throws when the RPC errors', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.state.rpcError = { message: 'boom' };
    await expect(noteClarityVisit()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('setChatAlertsMuted', () => {
  beforeEach(() => {
    h.insert.mockClear();
    h.del.mockClear();
    h.eq1.mockClear();
    h.eq2.mockClear();
    h.state.session = { user: { id: 'me' } };
  });
  it('inserts a row on mute', async () => {
    await setChatAlertsMuted('c1', true);
    expect(h.from).toHaveBeenCalledWith('chat_alert_mutes');
    expect(h.insert).toHaveBeenCalledWith({ profile_id: 'me', conversation_id: 'c1' });
  });
  it('ignores a duplicate-key conflict', async () => {
    h.insert.mockResolvedValueOnce({ error: { code: '23505', message: 'dup' } });
    await expect(setChatAlertsMuted('c1', true)).resolves.toBeUndefined();
  });
  it('deletes the row on unmute', async () => {
    await setChatAlertsMuted('c1', false);
    expect(h.del).toHaveBeenCalled();
    expect(h.eq1).toHaveBeenCalledWith('profile_id', 'me');
    expect(h.eq2).toHaveBeenCalledWith('conversation_id', 'c1');
  });
});

describe('the muted-alerts set belongs to one person', () => {
  it('drops a read that started for the previous person', async () => {
    const { ensureChatAlertMutesLoaded, resetChatAlertMutes, useChatAlertMutes } = await import('@/app/pages/chat/use-chat-alert-mutes');
    const { renderHook } = await import('@testing-library/react');
    let resolveOld!: (v: { data: { conversation_id: string }[]; error: null }) => void;
    const oldRead = new Promise<{ data: { conversation_id: string }[]; error: null }>((r) => { resolveOld = r; });
    const newRead = Promise.resolve({ data: [{ conversation_id: 'b-chat' }], error: null });
    h.from
      .mockImplementationOnce(() => ({ select: () => oldRead }) as never)
      .mockImplementationOnce(() => ({ select: () => newRead }) as never);

    resetChatAlertMutes();
    ensureChatAlertMutesLoaded(); // person A's read, still in flight
    resetChatAlertMutes(); // person B signs in
    ensureChatAlertMutesLoaded();
    await newRead;
    resolveOld({ data: [{ conversation_id: 'a-chat' }], error: null });
    await oldRead;
    await new Promise((r) => setTimeout(r, 0));

    const { result } = renderHook(() => useChatAlertMutes());
    expect([...result.current.muted]).toEqual(['b-chat']);
    resetChatAlertMutes();
  });
});
