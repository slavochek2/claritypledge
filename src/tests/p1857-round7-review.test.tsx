/**
 * P1857 round 7, fixes from the end-of-build review:
 * - D19: "Open meeting chat" gives up its fill while a question stands over the call, as Send and Submit do.
 * - D102: a watcher's round sheet leaves the pictures the room of a phone's Join line too, and its end question moves nothing.
 * - D93: Accept's fill follows a filled button scrolled into or out of sight.
 * - D101 and D96: the even grid's places and the way back's place, as pure arithmetic.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenMeetingChat } from '@/app/pages/chat/ClarifyMeetingChat';
import { ASK_YIELDS_LIGHT, SHEET_FRAME, joinLineVar } from '@/app/components/calls/room/room-style';
import { useOtherFilled } from '@/app/components/calls/room/use-other-filled';
import { evenGrid } from '@/app/components/calls/even-grid';
import { backFitsBeside } from '@/app/components/calls/room/use-back-beside-tabs';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('D19: Open meeting chat', () => {
  it('yields its fill to a question over the call', () => {
    render(<OpenMeetingChat onOpen={() => undefined} />);
    expect(screen.getByTestId('clarify-open-meeting-chat').className.split(' ')).toContain(ASK_YIELDS_LIGHT);
  });
});

describe('D102: a watcher\'s sheet and the Join line', () => {
  it('the Join line is set on a phone while someone else transcribes, never on a desktop', () => {
    expect(joinLineVar(true, false)).toBe('[--join-line:3rem]');
    expect(joinLineVar(false, false)).toBeUndefined();
    expect(joinLineVar(true, true)).toBeUndefined();
  });

  it('the sheet\'s cap subtracts it, at both heights', () => {
    const caps = SHEET_FRAME.phoneRound.split(' ').filter((c) => c.includes('max-h-[calc('));
    expect(caps).toHaveLength(2);
    for (const c of caps) expect(c).toContain('-var(--join-line,0px))]');
  });

  it('its round area keeps the end question\'s room, so opening the question moves nothing (P1767)', () => {
    expect(SHEET_FRAME.phoneRound.split(' ')).toContain('[&_[data-round-area]]:min-h-[11.25rem]');
  });
});

describe('D93: Accept follows a scroll', () => {
  it('a filled button scrolled into sight makes Accept give way, with no change to the page', () => {
    vi.useFakeTimers();
    const other = document.createElement('button');
    other.style.backgroundColor = 'rgb(37, 99, 235)';
    Object.defineProperty(other, 'checkVisibility', { value: () => true }); // jsdom has no layout
    document.body.appendChild(other);
    let inSight = false;
    const blank = document.createElement('div');
    document.body.appendChild(blank);
    const had = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => (inSight ? other : blank) });
    try {
      const own = { current: null };
      const { result } = renderHook(() => useOtherFilled(own));
      expect(result.current).toBe(false);
      inSight = true;
      act(() => { document.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(200); });
      expect(result.current).toBe(true);
      inSight = false;
      act(() => { blank.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(200); });
      expect(result.current).toBe(false);
    } finally {
      if (had) Object.defineProperty(document, 'elementFromPoint', had);
      else delete (document as unknown as Record<string, unknown>).elementFromPoint;
      other.remove();
      blank.remove();
    }
  });
});

describe('D101: the even grid', () => {
  it('places of 16:9, as large as the room allows, the gap between them', () => {
    // A wide room: the height decides. 2x2 in 1000x400: each place (400-6)/2 = 197 high, 350.2 wide.
    expect(evenGrid({ width: 1000, height: 400 }, 2, 2)).toEqual({ width: Math.floor(197 * 16 / 9 * 2 + 6), height: 400 });
    // A tall room: the width decides. 2x1 in 600x900: each place 297 wide, 167.06 high.
    expect(evenGrid({ width: 600, height: 900 }, 2, 1)).toEqual({ width: 600, height: Math.floor(297 * 9 / 16) });
  });

  it('a room not measured yet, or no places: null (the grid fills the room as before)', () => {
    expect(evenGrid({ width: 0, height: 400 }, 2, 2)).toBeNull();
    expect(evenGrid({ width: 800, height: 400 }, 0, 1)).toBeNull();
  });

  it('a room too narrow for the gaps gives places of no size, never a negative one', () => {
    expect(evenGrid({ width: 8, height: 400 }, 3, 1)).toEqual({ width: 12, height: 0 });
  });
});

describe('D96: the way back beside the tabs', () => {
  it('the answer is the same whether the arrow is in the row or not (no flicker between the two places)', () => {
    const names = [90, 80];
    for (let w = 150; w <= 320; w += 1) expect(backFitsBeside(w, names, false)).toBe(backFitsBeside(w - 44, names, true));
  });

  it('beside while both names fit in full beside the arrow, under once they do not', () => {
    // Both tabs as wide as the wider name plus padding: (90 + 16) * 2 = 212, plus the arrow 44 and the border 2 = 258.
    expect(backFitsBeside(258, [90, 80], false)).toBe(true);
    expect(backFitsBeside(257, [90, 80], false)).toBe(false);
  });

  it('nothing measured (no layout): it fits', () => {
    expect(backFitsBeside(0, [90], false)).toBe(true);
    expect(backFitsBeside(300, [], false)).toBe(true);
  });
});
