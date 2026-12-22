/**
 * @file p1857-round7-request-waits.test.tsx
 * @description P1857 round 7, found by the walk. D92: while a request to you waits, a phone's step card keeps Request to
 * listen's place with the same button drawn invisible, so Clarify keeps its size (an empty box shared the free width
 * differently, 6 px on a 375 px phone). Round 9, D110 (it replaced D93): what counts as "another filled button" is a filled
 * button that asks to be pressed and is on screen: a pressed choice that shows a state (a point's position) does not count,
 * nor does a button on the page under the call screen.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { RoomStepCard } from '@/app/components/calls/room/RoomStepCard';
import { QUIET_ATTR, makeFillKeeper } from '@/app/components/calls/room/one-filled';

afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.innerHTML = ''; });

const game = { authorNames: {}, listening: { busyAction: null, selfOptedIn: true, rosterLoaded: true } };
const card = (over: { onAsk?: () => void; keepAskPlace?: boolean }) => render(
  <RoomStepCard step={{ kind: 'idle' }} game={game as never} userId="u1" authors={{}} conversationId="c1" hidden={false}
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

describe('D110: another filled button is one that asks to be pressed', () => {
  const blue = (parent: Element, pressed?: boolean) => {
    const b = document.createElement('button');
    b.className = 'bg-blue-600';
    b.textContent = 'Press';
    if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
    parent.appendChild(b);
    return b;
  };
  /** The page (`#root`) with the call screen on it. */
  const page = () => {
    const root = document.createElement('div');
    root.id = 'root';
    const call = document.createElement('div');
    root.appendChild(call);
    document.body.appendChild(root);
    return { root, call, keeper: makeFillKeeper(call) };
  };

  it('a filled button on the call counts: the next one arrives blue-bordered', () => {
    const { call, keeper } = page();
    const first = blue(call);
    keeper.settle();
    const next = blue(call);
    keeper.settle();
    expect(first).not.toHaveAttribute(QUIET_ATTR);
    expect(next).toHaveAttribute(QUIET_ATTR);
  });

  it('a pressed choice that shows a state does not count; an unpressed one does', () => {
    for (const [pressed, quiet] of [[true, false], [false, true]] as const) {
      const { root, call, keeper } = page();
      blue(call, pressed);
      keeper.settle();
      const next = blue(call);
      keeper.settle();
      expect(next.hasAttribute(QUIET_ATTR)).toBe(quiet);
      root.remove();
    }
  });

  it('a filled button on the page under the call screen does not count', () => {
    const { root, call, keeper } = page();
    blue(root);
    keeper.settle();
    const next = blue(call);
    keeper.settle();
    expect(next).not.toHaveAttribute(QUIET_ATTR);
  });
});
