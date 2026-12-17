/**
 * P1857 round 2, D35: the desktop call of two remembers, on this device, whether it shows the other person large or the
 * two side by side; a switch shows at once in every reader.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { duoOnStage, roomStageShows, setDuoLayout, useDuoLayout } from '@/app/components/calls/duo-layout';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  setDuoLayout('spotlight');
  localStorage.clear();
});

describe('D35: the two-person layout on a desktop', () => {
  it('starts with the other person large, and a switch reaches every reader and is remembered', () => {
    const a = renderHook(() => useDuoLayout());
    const b = renderHook(() => useDuoLayout());
    expect(a.result.current).toBe('spotlight');
    act(() => setDuoLayout('side-by-side'));
    expect(a.result.current).toBe('side-by-side');
    expect(b.result.current).toBe('side-by-side');
    expect(localStorage.getItem('call-duo-layout')).toBe('side-by-side');
    act(() => setDuoLayout('spotlight'));
    expect(a.result.current).toBe('spotlight');
  });

  it('storage refused: the switch still holds for this page', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const a = renderHook(() => useDuoLayout());
    act(() => setDuoLayout('side-by-side'));
    expect(a.result.current).toBe('side-by-side');
  });
});

// Review round 1 (Opus): the More row switches a layout only where `Duo` is drawn.
describe('D35: the switch shows only where it changes something', () => {
  const two = { tiles: [{ identity: 'a' }, { identity: 'b' }] };

  it('a one-on-one call with the game on, or a group call, draws the room stage', () => {
    expect(roomStageShows('direct', true)).toBe(true);
    expect(roomStageShows('group', false)).toBe(true);
  });

  it('a one-on-one call without the game keeps today\'s layout: no switch', () => {
    expect(roomStageShows('direct', false)).toBe(false);
    expect(roomStageShows('ringing', true)).toBe(false);
  });

  it('two tiles, nobody pinned, no share: Duo; a pin or a share takes its place', () => {
    expect(duoOnStage(two, [])).toBe(true);
    expect(duoOnStage(two, ['a'])).toBe(false);
    expect(duoOnStage({ ...two, share: {} }, [])).toBe(false);
  });
});
