/**
 * @file p1809-held-in-chat.test.tsx
 * @description P1809 (founder, 2026-12-15): a guest's chat page is their meeting's chat only. Outside it (left, the call
 * ended, the Mirror) they get the sign-up, and Back goes to the meeting link, never to the closed chat.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const rpc = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { useHeldInChat, GUEST_LEFT_EVENT } from '@/app/pages/chat/use-held-in-chat';
import { heldReturnPath, rememberGuestChat, rememberGuestCode } from '@/app/data/guest-scope';

describe('useHeldInChat', () => {
  beforeEach(() => {
    localStorage.clear();
    rpc.mockReset();
  });

  it('in the meeting chat: yes', async () => {
    rpc.mockResolvedValue({ data: [{ conversation_id: 'meet' }, { conversation_id: 'mirror' }], error: null });
    const { result } = renderHook(() => useHeldInChat('meet', 'circle', 'ready'));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('a meeting they left: no, and Back goes to the meeting link', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    rememberGuestChat('meet');
    expect(heldReturnPath()).toBe('/chats/c/meet');
    rpc.mockResolvedValue({ data: [{ conversation_id: 'mirror' }], error: null });
    const { result } = renderHook(() => useHeldInChat('meet', 'circle', 'ready'));
    await waitFor(() => expect(result.current).toBe(false));
    expect(heldReturnPath()).toBe('/m/CODE22CODE22CODE22CODE2');
  });

  it('the Mirror: never, though they are a member of it', () => {
    rpc.mockResolvedValue({ data: [{ conversation_id: 'mirror' }], error: null });
    const { result } = renderHook(() => useHeldInChat('mirror', 'mirror', 'ready'));
    expect(result.current).toBe(false);
  });

  it('a server error is not a yes', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'x' } });
    const { result } = renderHook(() => useHeldInChat('meet', 'circle', 'ready'));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('a direct link to the Mirror before the chat list arrives: waits, then no', async () => {
    rpc.mockResolvedValue({ data: [{ conversation_id: 'meet' }, { conversation_id: 'mirror' }], error: null });
    const { result, rerender } = renderHook((p: { kind?: string; list: 'loading' | 'ready' | 'error' }) => useHeldInChat('mirror', p.kind, p.list), { initialProps: { list: 'loading' } as { kind?: string; list: 'loading' | 'ready' | 'error' } });
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(result.current).toBeNull();
    rerender({ kind: 'mirror', list: 'ready' });
    expect(result.current).toBe(false);
  });

  it('leaving from the call screen closes the chat behind it', async () => {
    rpc.mockResolvedValue({ data: [{ conversation_id: 'meet' }], error: null });
    const { result } = renderHook(() => useHeldInChat('meet', 'circle', 'ready'));
    await waitFor(() => expect(result.current).toBe(true));
    rpc.mockResolvedValue({ data: [], error: null });
    act(() => {
      window.dispatchEvent(new Event(GUEST_LEFT_EVENT));
    });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('an access check that throws is a no, not an endless loader', async () => {
    rpc.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useHeldInChat('meet', 'circle', 'ready'));
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('a chat list that failed to load is a no, even for a chat the server lists (it might be the Mirror)', async () => {
    rpc.mockResolvedValue({ data: [{ conversation_id: 'mirror' }], error: null });
    const { result } = renderHook(() => useHeldInChat('mirror', undefined, 'error'));
    expect(result.current).toBe(false);
  });
});
