/** The line that says, before the tap, that the place is public (founder, 2026-12-03). */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RsvpButton } from '@/app/prototypes/events/components/RsvpButton';
import { NAME_SHOWN_LINE } from '@/app/prototypes/events/components/registration-copy';

const base = { isPast: false, isFull: false, loading: false, onRsvp: vi.fn(), asksBeforeSeat: false, placesLeft: null };
const line = () => screen.queryByText(NAME_SHOWN_LINE);

describe('the name line under the register button', () => {
  it.each(['card', 'sticky_bar', 'card_bottom'] as const)('shows under %s, with and without questions first', (trigger) => {
    const { unmount } = render(<RsvpButton {...base} trigger={trigger} />);
    expect(line()).toBeInTheDocument();
    unmount();
    render(<RsvpButton {...base} trigger={trigger} asksBeforeSeat />);
    expect(line()).toBeInTheDocument();
  });
  it('is absent when no place can be taken', () => {
    const { rerender } = render(<RsvpButton {...base} trigger="card" isPast />);
    expect(line()).toBeNull();
    rerender(<RsvpButton {...base} trigger="card" isFull />);
    expect(line()).toBeNull();
    rerender(<RsvpButton {...base} trigger="card" isFull asksBeforeSeat />);
    expect(line()).toBeNull();
  });
});
