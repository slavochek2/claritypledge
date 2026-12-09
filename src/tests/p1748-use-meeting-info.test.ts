/**
 * @file p1748-use-meeting-info.test.ts
 * @description P1748 /finish round 7: a slow answer for the meeting you left never overwrites the one you opened.
 */
import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const pending = new Map<string, (v: unknown) => void>();
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: vi.fn((id: string) => new Promise((resolve) => pending.set(id, resolve))),
}));

import { useMeetingInfo } from '@/app/pages/chat/meeting/use-meeting-info';

describe('useMeetingInfo', () => {
  it('ignores a late answer for the previous meeting', async () => {
    const { result, rerender } = renderHook(({ id }) => useMeetingInfo(id), { initialProps: { id: 'A' } });
    rerender({ id: 'B' });
    await act(async () => pending.get('B')!({ code: 'codeB', isHost: false }));
    await waitFor(() => expect(result.current.info).toEqual({ code: 'codeB', isHost: false }));
    await act(async () => pending.get('A')!({ code: 'codeA', isHost: true }));
    expect(result.current.info, 'A answered late; B stays').toEqual({ code: 'codeB', isHost: false });
  });
});
