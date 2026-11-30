/**
 * P1711 review round 5v (Gemini 3, Codex 2): every write of my ring reaches its ref at once, before React renders. Round
 * 5u wrote four of fourteen writes through by hand; the rest reached the ref only at the next render, so a reply, a click
 * or a page close in between read the old ring. The setter itself now writes through, so all fourteen share one path,
 * and this test reads the ref inside `act`, where React has not rendered yet (the screen state is still the old one).
 */
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useOutgoingState, type Outgoing } from '@/app/contexts/direct-call-shared';

const ring: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'ringing', refusal: null };

describe('P1711 round 5v: my ring reaches its ref before the next render', () => {
  it('a plain write, then a write that reads the last one, each reach the ref before React renders', () => {
    const { result } = renderHook(() => useOutgoingState());
    act(() => {
      result.current[1](ring);
      expect(result.current[2].current).toBe(ring);
      expect(result.current[0]).toBeNull(); // control: not rendered yet, so the ref was written by the setter
      result.current[1]((o) => (o ? { ...o, phase: 'declined' } : o));
      expect(result.current[2].current?.phase).toBe('declined');
    });
    expect(result.current[0]?.phase).toBe('declined');
  });

  it('closing writes null to the ref before React renders', () => {
    const { result } = renderHook(() => useOutgoingState());
    act(() => result.current[1](ring));
    act(() => {
      result.current[1](null);
      expect(result.current[2].current).toBeNull();
      expect(result.current[0]).toBe(ring); // control: the screen state still shows the ring
    });
  });

  it('the setter keeps its identity across renders (effects keyed on it do not re-run)', () => {
    const { result, rerender } = renderHook(() => useOutgoingState());
    const first = result.current[1];
    act(() => result.current[1](ring));
    rerender();
    expect(result.current[1]).toBe(first);
  });
});
