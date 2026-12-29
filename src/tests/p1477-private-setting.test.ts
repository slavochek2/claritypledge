/**
 * P1477: whether a /live session is private. The switch counts before a session exists, the session's own setting after that, and once a session
 * has existed the switch is back at private: recording is an opt-in for each session (P1307 D12).
 */
import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePrivateSetting } from '@/app/pages/live/live-recording';

type S = { isPrivate?: boolean } | null;
const setup = (session: S, byDefault = true) => renderHook(({ s }: { s: S }) => usePrivateSetting(s, byDefault), { initialProps: { s: session } });

describe('usePrivateSetting', () => {
  it('before a session: the default, then what the switch says', () => {
    const { result } = setup(null);
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
    expect(setup(null, false).result.current[0]).toBe(false); // ?insights=on
  });

  it('with a session, also straight after a reload: its stored setting', () => {
    expect(setup({ isPrivate: false }).result.current[0]).toBe(false);
    expect(setup({ isPrivate: true }, false).result.current[0]).toBe(true);
  });

  it('after a recorded session the switch is back at private', () => {
    const { result, rerender } = setup(null);
    act(() => result.current[1](false));
    rerender({ s: { isPrivate: false } });
    expect(result.current[0]).toBe(false);
    rerender({ s: null });
    expect(result.current[0]).toBe(true);
  });

  it('a session without the field counts as private', () => {
    const { result, rerender } = setup(null, false);
    rerender({ s: {} });
    expect(result.current[0]).toBe(true);
  });
});
