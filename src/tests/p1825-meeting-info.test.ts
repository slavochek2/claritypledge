/**
 * @file p1825-meeting-info.test.ts
 * @description P1825 /finish round 5: a "meeting changed" heard while the tab is hidden is read once when the tab is shown.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getMeetingInfo = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/meeting-service', () => ({ getMeetingInfo }));

import { meetingInfoChanged, useMeetingInfo } from '@/app/pages/chat/meeting/use-meeting-info';

const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
const show = () => act(() => { setVisibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });

beforeEach(() => {
  vi.clearAllMocks();
  getMeetingInfo.mockResolvedValue({ code: 'x', isHost: true });
  setVisibility('visible');
});
afterEach(() => setVisibility('visible'));

describe('P1825 useMeetingInfo and a hidden tab', () => {
  it('reads at once while visible', async () => {
    renderHook(() => useMeetingInfo('c1'));
    await act(async () => undefined);
    getMeetingInfo.mockClear();
    act(() => meetingInfoChanged('c1'));
    expect(getMeetingInfo).toHaveBeenCalledTimes(1);
  });

  it('does not read while hidden, reads once when shown, and not again on a second show', async () => {
    renderHook(() => useMeetingInfo('c1'));
    await act(async () => undefined);
    getMeetingInfo.mockClear();
    setVisibility('hidden');
    act(() => meetingInfoChanged('c1'));
    expect(getMeetingInfo).not.toHaveBeenCalled();
    show();
    expect(getMeetingInfo).toHaveBeenCalledTimes(1);
    show();
    expect(getMeetingInfo).toHaveBeenCalledTimes(1);
  });
});
