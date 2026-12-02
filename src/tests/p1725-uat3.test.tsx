/**
 * P1725 live UAT round 3 (2026-12-02 night): regressions found by the founder in a real call.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { SliderTrack } from '@/app/components/partners/slider-track';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** A host that swaps the slider for a success view at 10, as the listening round's 10/10 view does. */
function SwapAtTen({ start, onCommit, onChangeSpy }: { start: number; onCommit: (v: number) => void; onChangeSpy: (v: number) => void }) {
  const [v, setV] = useState(start);
  if (v === 10) return <div data-testid="success">10/10</div>;
  return <SliderTrack value={v} onChange={(n) => { onChangeSpy(n); setV(n); }} onDebouncedChange={onCommit} debounceMs={300} ariaLabel="score" />;
}

describe('P1725 UAT 3: reaching 10 by dragging', () => {
  it('a drag that reaches 10 and swaps the slider away never writes the press-time value afterwards', () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const onCommit = vi.fn();
    const onChangeSpy = vi.fn();
    render(<SwapAtTen start={9} onCommit={onCommit} onChangeSpy={onChangeSpy} />);

    // Press at 9, drag to the far right: 10 swaps the slider for the success view mid-drag.
    fireEvent.pointerDown(screen.getByRole('slider'), { clientX: 90 });
    act(() => { document.dispatchEvent(new MouseEvent('pointermove', { clientX: 100 })); });
    expect(screen.getByTestId('success')).toBeInTheDocument();

    // The hand keeps moving and lets go after the slider is gone.
    act(() => { document.dispatchEvent(new MouseEvent('pointermove', { clientX: 100 })); });
    act(() => { document.dispatchEvent(new MouseEvent('pointerup', { clientX: 100 })); });
    act(() => { vi.advanceTimersByTime(1000); });

    expect(screen.getByTestId('success')).toBeInTheDocument();
    expect(onChangeSpy.mock.calls.map((c) => c[0])).toEqual([9, 10]);
    expect(onCommit.mock.calls.at(-1)?.[0]).toBe(10);
    expect(onCommit.mock.calls.map((c) => c[0])).not.toContain(9);
  });
});
