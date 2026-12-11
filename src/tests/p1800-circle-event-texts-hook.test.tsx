/**
 * @file p1800-circle-event-texts-hook.test.tsx
 * @description P1800 review r4: group-line names are never read while the tab is hidden, and a new line reads only
 * its own body (metered-services rule 3).
 */
import { renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ texts: vi.fn() }));
vi.mock('@/app/data/group-service', () => ({ circleEventTexts: h.texts }));

import { useCircleEventTexts } from '@/app/pages/chat/group/use-circle-event-texts';
import type { ChatMessage } from '@/app/data/chat-service';

const line = (id: string, body: string) => ({ id, body, systemKind: 'circle_event', isDeleted: false }) as unknown as ChatMessage;
const A = '{"e":"added","actor":"a","target":"b","title":null}';
const B = '{"e":"added","actor":"a","target":"c","title":null}';
const setHidden = (hidden: boolean) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });

afterEach(() => { setHidden(false); h.texts.mockReset(); });

describe('P1800 useCircleEventTexts', () => {
  it('reads nothing while the tab is hidden, then reads once it is visible', async () => {
    setHidden(true);
    h.texts.mockResolvedValue(new Map([[A, 'Ana added Ben']]));
    const { result } = renderHook(() => useCircleEventTexts([line('1', A)]));
    expect(h.texts).not.toHaveBeenCalled();
    setHidden(false);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current(A)).toBe('Ana added Ben'));
    expect(h.texts).toHaveBeenCalledTimes(1);
  });

  it('a new line reads only its own body', async () => {
    h.texts.mockImplementation(async (bodies: string[]) => new Map(bodies.map((b) => [b, b === A ? 'Ana added Ben' : 'Ana added Cy'])));
    const { result, rerender } = renderHook(({ m }) => useCircleEventTexts(m), { initialProps: { m: [line('1', A)] } });
    await waitFor(() => expect(result.current(A)).toBe('Ana added Ben'));
    rerender({ m: [line('1', A), line('2', B)] });
    await waitFor(() => expect(result.current(B)).toBe('Ana added Cy'));
    expect(h.texts).toHaveBeenNthCalledWith(2, [B]);
  });

  it('a line arriving while a read is pending requests only its own body', async () => {
    let release: (m: Map<string, string>) => void = () => {};
    h.texts.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    h.texts.mockImplementationOnce(async () => new Map([[B, 'Ana added Cy']]));
    const { result, rerender } = renderHook(({ m }) => useCircleEventTexts(m), { initialProps: { m: [line('1', A)] } });
    rerender({ m: [line('1', A), line('2', B)] });
    await waitFor(() => expect(h.texts).toHaveBeenCalledTimes(2));
    expect(h.texts).toHaveBeenNthCalledWith(2, [B]);
    act(() => release(new Map([[A, 'Ana added Ben']])));
    await waitFor(() => expect(result.current(A)).toBe('Ana added Ben'));
    expect(h.texts).toHaveBeenCalledTimes(2);
  });

  it('a failed read is tried again when the tab becomes visible', async () => {
    h.texts.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Map([[A, 'Ana added Ben']]));
    const { result } = renderHook(() => useCircleEventTexts([line('1', A)]));
    await waitFor(() => expect(result.current(A)).toBe('Group updated'));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(result.current(A)).toBe('Ana added Ben'));
  });
});
