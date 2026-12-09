/**
 * P1810: a signed-in person's open tab records a visit when it becomes visible or focused, and stops after unmount.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ note: vi.fn(async () => undefined) }));
vi.mock('@/app/data/message-alerts', () => ({ noteClarityVisit: h.note }));
vi.mock('@/app/pages/chat/use-chat-alert-mutes', () => ({
  ensureChatAlertMutesLoaded: vi.fn(),
  resetChatAlertMutes: vi.fn(),
}));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ clearDraftsExcept: vi.fn() }));
vi.mock('@/app/pages/chat/link-card-cache', () => ({ clearLinkCardCache: vi.fn() }));
vi.mock('@/app/pages/chat/reaction-store', () => ({ clearReactionStore: vi.fn() }));

import { useUserScopedReset } from '@/app/pages/chat/use-user-scoped-reset';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

describe('useUserScopedReset visit pings', () => {
  beforeEach(() => {
    h.note.mockClear();
    setVisibility('visible');
  });

  it('pings on sign-in, on becoming visible and on focus; not when hidden', () => {
    renderHook(() => useUserScopedReset('me'));
    expect(h.note).toHaveBeenCalledTimes(1);
    expect(h.note).toHaveBeenLastCalledWith('me');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.note).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('focus'));
    expect(h.note).toHaveBeenCalledTimes(3);
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.note).toHaveBeenCalledTimes(3);
  });

  it('does not ping when signed out', () => {
    renderHook(() => useUserScopedReset(null));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(h.note).not.toHaveBeenCalled();
  });

  it('no listener fires after unmount', () => {
    const { unmount } = renderHook(() => useUserScopedReset('me'));
    unmount();
    h.note.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(h.note).not.toHaveBeenCalled();
  });
});
