/**
 * P1857 round 7, fixes from the end-of-build review:
 * - D19, D110: "Open meeting chat" arrives blue-bordered while another filled button shows, as every button on the call.
 * - D102: a watcher's round sheet leaves the pictures the room of a phone's Join line too, and its end question moves nothing.
 * - D110 (it replaced D93): a filled button scrolled out of its list frees the fill; one scrolled back arrives again.
 * - D101 and D96: the even grid's places and the way back's place, as pure arithmetic.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenMeetingChat } from '@/app/pages/chat/ClarifyMeetingChat';
import { SHEET_FRAME, joinLineVar } from '@/app/components/calls/room/room-style';
import { QUIET_ATTR, makeFillKeeper, useOneFilled } from '@/app/components/calls/room/one-filled';
import { evenGrid } from '@/app/components/calls/even-grid';
import { backFitsBeside } from '@/app/components/calls/room/use-back-beside-tabs';

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('D19, D110: Open meeting chat', () => {
  it('D110: it is filled alone, and arrives blue-bordered when another filled button is on screen', () => {
    const alone = render(<OpenMeetingChat onOpen={() => undefined} />);
    const keeper = makeFillKeeper(document.body);
    keeper.settle();
    expect(screen.getByTestId('clarify-open-meeting-chat').classList.contains('bg-blue-600')).toBe(true);
    expect(screen.getByTestId('clarify-open-meeting-chat')).not.toHaveAttribute(QUIET_ATTR);
    alone.unmount();
    keeper.settle();
    const other = document.createElement('button');
    other.className = 'bg-blue-600';
    other.textContent = 'Other';
    document.body.appendChild(other);
    keeper.settle();
    render(<OpenMeetingChat onOpen={() => undefined} />);
    keeper.settle();
    expect(screen.getByTestId('clarify-open-meeting-chat')).toHaveAttribute(QUIET_ATTR);
    other.remove();
  });
});

describe('D102: a watcher\'s sheet and the Join line', () => {
  it('the Join line is set on a phone while someone else transcribes, never on a desktop', () => {
    expect(joinLineVar(true, false)).toBe('[--join-line:3rem]');
    expect(joinLineVar(false, false)).toBeUndefined();
    expect(joinLineVar(true, true)).toBeUndefined();
  });

  // Round 12, D132: the room is a variable now, so that the sheet can keep its least height where the room is smaller.
  it('the sheet\'s room subtracts it, at both heights', () => {
    const rooms = SHEET_FRAME.phoneRound.split(' ').filter((c) => c.includes('[--round-room:calc('));
    expect(rooms).toHaveLength(2);
    for (const c of rooms) expect(c).toContain('-var(--join-line,0px))]');
  });

  it('its round area keeps the end question\'s room, so opening the question moves nothing (P1767)', () => {
    expect(SHEET_FRAME.phoneRound.split(' ')).toContain('[&_[data-round-area]]:min-h-[11.25rem]');
  });
});

describe('D110: the fill follows a scroll', () => {
  const rect = (y: number, height: number) => () => ({ x: 0, y, width: 100, height, left: 0, right: 100, top: y, bottom: y + height, toJSON: () => ({}) }) as DOMRect;

  it('D110: a filled button scrolled out of its list frees the fill; scrolled back it arrives again, blue-bordered', () => {
    const call = document.createElement('div');
    const own = document.createElement('div');
    const list = document.createElement('div');
    list.style.overflowY = 'auto';
    Object.defineProperty(list, 'scrollHeight', { value: 500 });
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    list.getBoundingClientRect = rect(0, 100);
    const blue = () => {
      const b = document.createElement('button');
      b.className = 'bg-blue-600';
      b.textContent = 'Press';
      return b;
    };
    const first = blue();
    first.getBoundingClientRect = rect(10, 40);
    list.appendChild(first);
    own.appendChild(list);
    call.appendChild(own);
    document.body.appendChild(call);
    const view = renderHook(() => useOneFilled({ current: own }));
    expect(first).not.toHaveAttribute(QUIET_ATTR);
    first.getBoundingClientRect = rect(300, 40); // scrolled out of the list, nothing on the page changes
    act(() => { list.dispatchEvent(new Event('scroll')); });
    const second = blue();
    call.appendChild(second);
    act(() => { window.dispatchEvent(new Event('resize')); });
    expect(second).not.toHaveAttribute(QUIET_ATTR);
    first.getBoundingClientRect = rect(10, 40);
    act(() => { list.dispatchEvent(new Event('scroll')); });
    expect(first).toHaveAttribute(QUIET_ATTR);
    expect(second).not.toHaveAttribute(QUIET_ATTR);
    view.unmount();
    expect(first).not.toHaveAttribute(QUIET_ATTR);
    call.remove();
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
