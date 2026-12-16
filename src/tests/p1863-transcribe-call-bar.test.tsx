/**
 * P1863: in the transcribe room the call bar spans the page. It draws outside the 672 px text column, above it, and the
 * stylesheet moves the space that clears the navigation from the column to the bar's row only while that row shows
 * something, so a room with no call does not move. jsdom has no layout: the measured edges are in e2e/p1711-chat-calls.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/components/calls/call-bar-slot', () => ({ CallBarPageSlot: () => <div data-testid="call-bar-slot" /> }));
import { RoomFrame } from '@/app/pages/transcribe-room-frame';

describe('P1863 the transcribe room and its call bar', () => {
  it('the bar is the row right above the column, not inside it', () => {
    render(<RoomFrame testId="room"><p>text</p></RoomFrame>);
    const column = screen.getByText('text').parentElement!;
    const row = screen.getByTestId('call-bar-slot').parentElement!;
    expect(column.className).toContain('max-w-2xl');
    expect(column.contains(row)).toBe(false);
    expect(row.nextElementSibling).toBe(column);
    expect(row.className).not.toContain('max-w');
  });
  it('the column gives up the navigation space only while the row shows something', () => {
    render(<RoomFrame testId="room"><p>text</p></RoomFrame>);
    const css = readFileSync('src/index.css', 'utf8');
    const rule = /(\[data-room-bar\]:has\([^{]*)\{\s*padding-top: 1rem !important;/.exec(css)?.[1]?.trim();
    expect(rule).toBe('[data-room-bar]:has([data-testid="call-bar-slot"]:not(:empty)) + [data-clears-nav="1"]');
    const column = screen.getByText('text').parentElement!;
    expect(column.matches(rule!), 'no call: the column keeps its own padding').toBe(false);
    screen.getByTestId('call-bar-slot').append(document.createElement('div'));
    expect(column.matches(rule!), 'a bar: the row clears the navigation instead').toBe(true);
  });
});
