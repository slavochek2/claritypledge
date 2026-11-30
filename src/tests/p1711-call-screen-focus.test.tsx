/**
 * P1711 D24, review round 5 (Gemini 8, GLM 4): the call screen's focus. Focus moves into it when it opens, Tab and
 * Shift+Tab wrap at its edges, a Tab inside a dialog or the incoming card on top is left to them, and focus returns when
 * it closes. jsdom does not move focus on Tab itself, so a Tab the hook leaves alone shows as not prevented.
 */
import { fireEvent, render } from '@testing-library/react';
import { StrictMode, useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useFocusTrap } from '@/app/components/calls/use-focus-trap';

function Screen() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" data-testid="screen">
      <button type="button">first</button>
      <button type="button">middle</button>
      <button type="button" disabled>off</button>
      <button type="button">last</button>
    </div>
  );
}

function Page({ open, card = false }: { open: boolean; card?: boolean }) {
  return (
    <>
      <button type="button">behind</button>
      {card && <div role="alertdialog"><button type="button">accept</button></div>}
      {open && <Screen />}
    </>
  );
}

const byText = (t: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === t)!;
const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey });

afterEach(() => {
  (document.activeElement as HTMLElement | null)?.blur();
});

describe('P1711 the call screen keeps keyboard focus', () => {
  it('opening moves focus from the page underneath into the screen', () => {
    const view = render(<Page open={false} />);
    byText('behind').focus();
    view.rerender(<Page open />);
    expect(document.activeElement).toBe(view.getByTestId('screen'));
  });

  it('Tab from the last control goes to the first, and Shift+Tab from the first to the last', () => {
    render(<Page open />);
    byText('last').focus();
    expect(tab()).toBe(false); // prevented
    expect(document.activeElement).toBe(byText('first'));
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(byText('last'));
  });

  it('control: Tab between two controls inside is left to the browser', () => {
    render(<Page open />);
    byText('first').focus();
    expect(tab()).toBe(true); // not prevented
    expect(document.activeElement).toBe(byText('first'));
  });

  it('a Tab with focus on the page underneath goes into the screen', () => {
    render(<Page open />);
    byText('behind').focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(byText('first'));
  });

  it('the incoming card on top keeps its focus: opening does not take it, and its Tab is left alone', () => {
    const view = render(<Page open={false} card />);
    byText('accept').focus();
    view.rerender(<Page open card />);
    expect(document.activeElement).toBe(byText('accept'));
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe(byText('accept'));
  });

  it('closing gives focus back to where it was', () => {
    const view = render(<Page open={false} />);
    byText('behind').focus();
    view.rerender(<Page open />);
    view.rerender(<Page open={false} />);
    expect(document.activeElement).toBe(byText('behind'));
  });
});

// Added after the review of the round-5 delta (Gemini delta 5, GLM delta 2 and 3).
function ScreenWithMenu() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true">
      <button type="button">first</button>
      {/* The chat's message menu is drawn inside the screen and has no Tab handling of its own (chat-kit PopMenu). */}
      <div role="menu"><button type="button" role="menuitem">item</button></div>
    </div>
  );
}

function ScreenWithHidden() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  // jsdom has no layout and no checkVisibility: the hidden control says so itself, as a browser would for display: none.
  const hide = (el: HTMLButtonElement | null) => {
    if (el) Object.assign(el, { checkVisibility: () => false });
  };
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true">
      <button type="button">first</button>
      <button type="button">last</button>
      <button type="button" ref={hide}>hidden</button>
    </div>
  );
}

describe('P1711 the call screen focus, review of the round-5 delta', () => {
  it('GLM delta 2: Tab from the last item of a menu inside the screen wraps to the first control', () => {
    render(<ScreenWithMenu />);
    byText('item').focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(byText('first'));
  });

  it('Gemini delta 5 / GLM delta 3: a control hidden from view is not a wrap target', () => {
    render(<ScreenWithHidden />);
    byText('last').focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(byText('first'));
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(byText('last'));
  });
});

// Added after the Opus review of the round-5c delta (M-A, L-3). The incoming card is a modal alertdialog drawn over the
// screen, outside it in the page (IncomingCall.tsx).
function PageWithCard({ open }: { open: boolean }) {
  return (
    <>
      <button type="button">behind</button>
      {open && <Screen />}
      {/* tabIndex -1, as on the real card: focus can be put on the card itself (review round 5d, GLM partial 1). */}
      <div role="alertdialog" aria-modal="true" tabIndex={-1}>
        <button type="button">accept</button>
        <button type="button">decline</button>
      </div>
    </>
  );
}

describe('P1711 the call screen focus, with the incoming card up (Opus round 5c)', () => {
  it('M-A: the screen closing while focus is on the card leaves it on the card', () => {
    const view = render(<PageWithCard open={false} />);
    byText('behind').focus();
    view.rerender(<PageWithCard open />);
    byText('accept').focus();
    view.rerender(<PageWithCard open={false} />);
    expect(document.activeElement).toBe(byText('accept'));
  });

  it('M-A control: the screen closing with focus inside it still gives focus back to the page', () => {
    const view = render(<Page open={false} />);
    byText('behind').focus();
    view.rerender(<Page open />);
    byText('middle').focus();
    view.rerender(<Page open={false} />);
    expect(document.activeElement).toBe(byText('behind'));
  });

  it('L-3: a Tab from the screen goes to the card, so Accept and Decline stay reachable by keyboard', () => {
    render(<PageWithCard open />);
    byText('last').focus();
    expect(tab()).toBe(false);
    expect(document.activeElement).toBe(byText('accept'));
    byText('first').focus();
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(byText('decline'));
  });

  it('L-3: a Tab inside the card is still left to the card', () => {
    render(<PageWithCard open />);
    byText('accept').focus();
    expect(tab()).toBe(true);
  });
});

// Added after the review of round 5d (GLM, partial run, lead 1): focus inside the screen when it closes under the card
// must not go to the page behind the card, where the next Enter would press a hidden control.
describe('P1711 the call screen closing under the incoming card (review round 5d)', () => {
  it('focus inside the screen goes to the card, not to the page behind it', () => {
    const view = render(<PageWithCard open={false} />);
    byText('behind').focus();
    view.rerender(<PageWithCard open />);
    byText('middle').focus();
    view.rerender(<PageWithCard open={false} />);
    expect(document.activeElement).toBe(document.querySelector('[role="alertdialog"]'));
  });
});

// Added after the Opus review of round 5d (N9): the card uses this hook too (IncomingCall.tsx). Answered or declined by
// keyboard while the screen stays open ("End and accept", or Decline while my call rings out), focus would fall to the
// page body, outside every dialog; it goes to the screen still open under the card.
function TrappedCard({ focusAccept = true }: { focusAccept?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return (
    <div ref={ref} role="alertdialog" aria-modal="true" tabIndex={-1}>
      <button type="button" autoFocus={focusAccept}>accept</button>
      <button type="button">decline</button>
    </div>
  );
}

function ScreenAndCard({ screen, card, focusAccept }: { screen: boolean; card: boolean; focusAccept?: boolean }) {
  return (
    <>
      <button type="button">behind</button>
      {screen && <Screen />}
      {card && <TrappedCard focusAccept={focusAccept} />}
    </>
  );
}

describe('P1711 the incoming card closing over the open call screen (review round 5d, Opus N9)', () => {
  it('focus on the card goes to the screen, not to the page body', () => {
    const view = render(<ScreenAndCard screen card={false} />);
    view.rerender(<ScreenAndCard screen card />);
    expect(document.activeElement).toBe(byText('accept'));
    view.rerender(<ScreenAndCard screen card={false} />);
    expect(document.activeElement).toBe(document.querySelector('[data-testid="screen"]'));
  });

  it('control: the screen closing on its own still gives focus back to the page', () => {
    const view = render(<ScreenAndCard screen={false} card={false} />);
    byText('behind').focus();
    view.rerender(<ScreenAndCard screen card={false} />);
    byText('middle').focus();
    view.rerender(<ScreenAndCard screen={false} card={false} />);
    expect(document.activeElement).toBe(byText('behind'));
  });
});

describe('P1711 a closing card never sends focus under the open screen (review round 5d, Opus N9)', () => {
  it('a card that opened while a page control under the screen had focus gives it to the screen, not to that control', () => {
    // A card whose Accept did not take focus saves the page control it found focused, which the open screen covers.
    const view = render(<ScreenAndCard screen card={false} />);
    byText('behind').focus();
    view.rerender(<ScreenAndCard screen card focusAccept={false} />);
    expect(document.activeElement).toBe(document.querySelector('[role="alertdialog"]'));
    view.rerender(<ScreenAndCard screen card={false} />);
    expect(document.activeElement).not.toBe(byText('behind'));
    expect(document.querySelector('[data-testid="screen"]')!.contains(document.activeElement)).toBe(true);
  });
});

describe('P1711 the focus trap under StrictMode, and two traps closing together (review round 5e, Opus R1, R2)', () => {
  it('StrictMode (dev and the e2e server): a card arriving over the open screen keeps Accept focused', () => {
    const view = render(<StrictMode><ScreenAndCard screen card={false} /></StrictMode>);
    view.rerender(<StrictMode><ScreenAndCard screen card /></StrictMode>);
    expect(document.activeElement).toBe(byText('accept'));
  });
  it('StrictMode: the screen opened under the card gets focus, as without StrictMode', () => {
    const view = render(<StrictMode><ScreenAndCard screen={false} card /></StrictMode>);
    byText('behind').focus();
    view.rerender(<StrictMode><ScreenAndCard screen card /></StrictMode>);
    expect(document.activeElement).toBe(document.querySelector('[data-testid="screen"]'));
  });
  it('the screen and the card closing together give focus back to the page control', () => {
    const view = render(<ScreenAndCard screen={false} card={false} />);
    byText('behind').focus();
    view.rerender(<ScreenAndCard screen card={false} />);
    view.rerender(<ScreenAndCard screen card />);
    byText('middle').focus();
    view.rerender(<ScreenAndCard screen={false} card={false} />);
    expect(document.activeElement).toBe(byText('behind'));
  });
});
