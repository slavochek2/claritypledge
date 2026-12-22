/**
 * P1857 D102, D115: on a phone, what the call says under the pictures (the microphone was lost) takes its room from the round's
 * sheet, not from the pictures, and the sheet never gets lower than Submit needs.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSaidHeight } from '@/app/components/calls/room/use-said-height';
import { PAIR_ROOM, ROUND_CARD_HEIGHT } from '@/app/components/calls/room/room-style';

let resized: (() => void)[] = [];
let height = 0;
beforeEach(() => {
  resized = [];
  height = 0;
  vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized.push(cb); } observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function Column({ on }: { on: boolean }) {
  const column = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLDivElement>(null);
  useSaidHeight(column, said, on);
  return <div ref={column} data-testid="column"><div ref={said} /></div>;
}
const line = () => screen.getByTestId('column').style.getPropertyValue('--said-line');

describe('the height of what is said', () => {
  it('is written on the call\'s column, follows it as it changes, and goes on a desktop', () => {
    const v = render(<Column on />);
    expect(line()).toBe('0px');
    height = 74;
    act(() => resized.forEach((r) => r()));
    expect(line()).toBe('74px');
    v.rerender(<Column on={false} />);
    expect(line()).toBe('');
  });

  it('is counted in the room the pictures keep, for two people and for a group at both heights', () => {
    const rooms = [...Object.values(PAIR_ROOM).join(' ').matchAll(/--pair-room:([^\]]+)\]/g)].map((m) => m[1]);
    expect(rooms).toHaveLength(3);
    for (const room of rooms) expect(room).toContain('+var(--said-line,0px)+');
  });

  it('never takes the room Submit and End round need', () => {
    expect(ROUND_CARD_HEIGHT).toContain('max-h-[max(calc(100%-var(--pair-room,40%)),11.75rem)]');
  });
});
