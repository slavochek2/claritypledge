/**
 * @file p1857-round7-request-waits.test.tsx
 * @description P1857 round 7, found by the walk. D92: while a request to you waits, a phone's step card keeps Request to
 * listen's place with the same button drawn invisible, so Clarify keeps its size (an empty box shared the free width
 * differently, 6 px on a 375 px phone). D93: what counts as "another filled button" is what the eye sees: a pressed choice
 * that shows a state (a point's position) does not count, nor does a button something covers (the chat page under the
 * call screen).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RoomStepCard } from '@/app/components/calls/room/RoomStepCard';
import { otherFilledShown } from '@/app/components/calls/room/use-other-filled';

afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

const game = { authorNames: {}, listening: { busyAction: null, selfOptedIn: true, rosterLoaded: true } };
const card = (over: { onAsk?: () => void; keepAskPlace?: boolean }) => render(
  <RoomStepCard step={{ kind: 'idle' }} game={game as never} userId="u1" authors={{}} conversationId="c1" hidden={false} quiet={false}
    onClarify={() => undefined} {...over} />,
);

describe('D92: a request to you waits on a phone', () => {
  it('Request to listen is gone and its place is held by the same button, invisible, unreachable and unnamed', () => {
    const view = card({ onAsk: () => undefined });
    const ask = screen.getByTestId('call-request-to-listen');
    const asked = ask.className;
    view.unmount();
    card({ keepAskPlace: true });
    expect(screen.queryByTestId('call-request-to-listen')).toBeNull();
    const held = screen.getByTestId('next-step').querySelector('button[aria-hidden="true"]') as HTMLButtonElement;
    expect(held).not.toBeNull();
    expect(held.className).toContain('invisible');
    expect(held.tabIndex).toBe(-1);
    // The same size: everything but the visibility is the button it stands in for. Held sideways the buttons stand in a
    // column, so there the place is not held at all.
    expect(held.className.split(' ').filter((c) => !asked.split(' ').includes(c))).toEqual(['invisible', '[@media(max-height:500px)]:hidden']);
    expect(held.textContent).toBe(ask.textContent);
    expect(screen.getByTestId('call-clarify')).toBeTruthy();
  });

  it('without a request waiting nothing holds a place', () => {
    card({});
    expect(screen.getByTestId('next-step').querySelector('button[aria-hidden="true"]')).toBeNull();
  });
});

describe('D93: another filled button is one the eye sees', () => {
  const blue = (pressed?: boolean) => {
    const b = document.createElement('button');
    b.style.backgroundColor = 'rgb(37, 99, 235)';
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    Object.defineProperty(b, 'checkVisibility', { value: () => true });
    document.body.appendChild(b);
    return b;
  };

  it('a filled button on top counts', () => {
    const b = blue();
    document.elementFromPoint = () => b;
    expect(otherFilledShown(null)).toBe(true);
  });

  it('a pressed choice that shows a state does not count; an unpressed one does', () => {
    const b = blue(true);
    document.elementFromPoint = () => b;
    expect(otherFilledShown(null)).toBe(false);
    b.setAttribute('aria-pressed', 'false');
    expect(otherFilledShown(null)).toBe(true);
  });

  it('a filled button that something covers does not count', () => {
    blue();
    const cover = document.createElement('div');
    document.body.appendChild(cover);
    document.elementFromPoint = () => cover;
    expect(otherFilledShown(null)).toBe(false);
  });
});
