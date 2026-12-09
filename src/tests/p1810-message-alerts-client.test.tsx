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
  const toast = { error: vi.fn() };
  return { state, insert, eq1, eq2, del, rpc, from, getSession, toast };
});
vi.mock('sonner', () => ({ toast: h.toast }));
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

  it('two overlapping calls send exactly one RPC', async () => {
    await Promise.all([noteClarityVisit(), noteClarityVisit()]);
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it("a call for a new person never joins the previous person's request still in flight", async () => {
    h.state.session = { user: { id: 'old' } };
    const first = noteClarityVisit('old');
    h.state.session = { user: { id: 'me' } };
    const second = noteClarityVisit('me');
    await Promise.all([first, second]);
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });

  it('sends nothing when the session already belongs to someone else', async () => {
    await noteClarityVisit('old');
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('throttles to one call per VISIT_PING_INTERVAL_MS', async () => {
    await noteClarityVisit();
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + VISIT_PING_INTERVAL_MS + 1000);
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });
  it('a second person on the same browser still pings within the ping interval', async () => {
    await noteClarityVisit();
    h.state.session = { user: { id: 'other' } };
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('cp:p1810:last-visit-ping:me')).not.toBeNull();
    expect(localStorage.getItem('cp:p1810:last-visit-ping:other')).not.toBeNull();
  });
  it('a failed RPC does not start the throttle', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    h.state.rpcError = { message: 'boom' };
    await noteClarityVisit();
    h.state.rpcError = null;
    await noteClarityVisit();
    expect(h.rpc).toHaveBeenCalledTimes(2);
    warn.mockRestore();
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

describe('useChatAlertMutes setMuted', () => {
  const tableMock = () => ({ insert: h.insert, delete: h.del, select: async () => ({ data: [], error: null }) }) as never;
  async function mountLoaded() {
    const { act, renderHook } = await import('@testing-library/react');
    const { resetChatAlertMutes, useChatAlertMutes } = await import('@/app/pages/chat/use-chat-alert-mutes');
    resetChatAlertMutes();
    const hook = renderHook(() => useChatAlertMutes());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return { ...hook, act, resetChatAlertMutes };
  }
  beforeEach(() => {
    h.from.mockImplementation(tableMock);
    h.insert.mockClear();
    h.state.session = { user: { id: 'me' } };
    h.toast.error.mockClear();
  });
  afterEach(() => h.from.mockImplementation(() => ({ insert: h.insert, delete: h.del }) as never));

  it('reverts and toasts when the write fails', async () => {
    const { result, act, resetChatAlertMutes } = await mountLoaded();
    h.insert.mockResolvedValueOnce({ error: { code: 'x', message: 'nope' } });
    await act(async () => { await result.current.setMuted('c1', true); });
    expect(result.current.muted.has('c1')).toBe(false);
    expect(h.toast.error).toHaveBeenCalledWith('Could not mute alerts.');
    resetChatAlertMutes();
  });

  it('a failure that lands after sign-out neither reverts nor toasts', async () => {
    const { result, act, resetChatAlertMutes } = await mountLoaded();
    let failMute!: (v: { error: unknown }) => void;
    h.insert.mockImplementationOnce(() => new Promise((r) => { failMute = r; }));
    let slow!: Promise<void>;
    await act(async () => { slow = result.current.setMuted('c1', true); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { resetChatAlertMutes(); }); // sign-out; the next person mutes the same chat
    await act(async () => { await result.current.setMuted('c1', true); });
    expect(result.current.muted.has('c1')).toBe(true);
    await act(async () => { failMute({ error: { code: 'x', message: 'late failure' } }); await slow; });
    expect(result.current.muted.has('c1')).toBe(true);
    expect(h.toast.error).not.toHaveBeenCalled();
    resetChatAlertMutes();
  });

  it('a slow failing mute does not undo a later unmute of the same chat', async () => {
    const { result, act, resetChatAlertMutes } = await mountLoaded();
    let failMute!: (v: { error: unknown }) => void;
    h.insert.mockImplementationOnce(() => new Promise((r) => { failMute = r; }));
    let slow!: Promise<void>;
    await act(async () => { slow = result.current.setMuted('c1', true); await new Promise((r) => setTimeout(r, 0)); });
    expect(result.current.muted.has('c1')).toBe(true);
    await act(async () => { await result.current.setMuted('c1', false); });
    await act(async () => { failMute({ error: { code: 'x', message: 'late failure' } }); await slow; });
    expect(result.current.muted.has('c1')).toBe(false);
    expect(h.toast.error).not.toHaveBeenCalled();
    resetChatAlertMutes();
  });
});

describe('toggles made while the first read is in flight', () => {
  it('keep their in-memory value when the read lands', async () => {
    const { ensureChatAlertMutesLoaded, resetChatAlertMutes, useChatAlertMutes } = await import('@/app/pages/chat/use-chat-alert-mutes');
    const { act, renderHook } = await import('@testing-library/react');
    let resolveLoad!: (v: { data: { conversation_id: string }[]; error: null }) => void;
    const load = new Promise<{ data: { conversation_id: string }[]; error: null }>((r) => { resolveLoad = r; });
    h.state.session = { user: { id: 'me' } };
    h.from.mockImplementation(() => ({ select: () => load, insert: h.insert, delete: h.del }) as never);
    try {
      resetChatAlertMutes();
      ensureChatAlertMutesLoaded(); // read pending
      const { result } = renderHook(() => useChatAlertMutes());
      await act(async () => { await result.current.setMuted('chat-x', true); });
      await act(async () => { await result.current.setMuted('chat-y', false); });
      await act(async () => {
        resolveLoad({ data: [{ conversation_id: 'chat-y' }], error: null }); // the server still says Y is muted
        await load;
        await new Promise((r) => setTimeout(r, 0));
      });
      expect(result.current.muted.has('chat-x')).toBe(true);
      expect(result.current.muted.has('chat-y')).toBe(false);
    } finally {
      resetChatAlertMutes();
      h.from.mockImplementation(() => ({ insert: h.insert, delete: h.del }) as never);
    }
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
