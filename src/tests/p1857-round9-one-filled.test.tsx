/**
 * P1857 round 9, D110: a button's look is decided when it appears and never changes while it is shown. The first filled
 * button keeps its fill; one that arrives beside it arrives blue-bordered (data-call-quiet).
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QUIET_ATTR, makeFillKeeper, useOneFilled } from '@/app/components/calls/room/one-filled';

let call: HTMLElement;
let keeper: ReturnType<typeof makeFillKeeper>;

function button(label: string, parent: Element = call, className = 'bg-blue-600') {
  const el = document.createElement('button');
  el.className = className;
  el.textContent = label;
  parent.appendChild(el);
  return el;
}
/** A new button arrives, and the keeper looks. */
function arrive(label: string, parent?: Element) {
  const el = button(label, parent);
  keeper.settle();
  return el;
}
const quiet = (el: Element) => el.hasAttribute(QUIET_ATTR);

beforeEach(() => {
  call = document.createElement('div');
  document.body.appendChild(call);
  keeper = makeFillKeeper(call);
});
afterEach(() => {
  cleanup();
  keeper.clear();
  document.body.innerHTML = '';
});

describe('D110: one filled button, decided on arrival', () => {
  it('the first keeps its fill, the later one arrives blue-bordered, and neither changes when the other goes', () => {
    const first = arrive('First');
    const later = arrive('Later');
    expect(quiet(first)).toBe(false);
    expect(quiet(later)).toBe(true);
    first.remove();
    keeper.settle();
    expect(quiet(later)).toBe(true);
  });

  it('a removed filled button frees the fill for the next arrival', () => {
    arrive('First').remove();
    keeper.settle();
    expect(quiet(arrive('Next'))).toBe(false);
  });

  it('hidden and shown again, it arrives again', () => {
    const first = arrive('First');
    first.classList.add('hidden');
    keeper.settle();
    const second = arrive('Second');
    expect(quiet(second)).toBe(false);
    first.classList.remove('hidden');
    keeper.settle();
    expect(quiet(first)).toBe(true);
    expect(quiet(second)).toBe(false);
  });

  it('a dialog over the call is a layer of its own', () => {
    arrive('Behind');
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.appendChild(dialog);
    const inDialog = arrive('In the dialog', dialog);
    expect(quiet(inDialog)).toBe(false);
    expect(quiet(arrive('Second in the dialog', dialog))).toBe(true);
  });

  it('a pressed toggle and a button of the tray do not count', () => {
    const toggle = button('Pressed');
    toggle.setAttribute('aria-pressed', 'true');
    const tray = document.createElement('div');
    tray.setAttribute('data-testid', 'call-controls-bar');
    call.appendChild(tray);
    const inTray = button('In the tray', tray);
    keeper.settle();
    expect(quiet(arrive('Asks'))).toBe(false);
    expect(quiet(toggle)).toBe(false);
    expect(quiet(inTray)).toBe(false);
  });

  it('the chat\'s Send and microphone count though they are icons (D19); a message\'s play button does not', () => {
    const play = button('');
    keeper.settle();
    const composer = document.createElement('footer');
    composer.setAttribute('data-testid', 'composer');
    call.appendChild(composer);
    const send = arrive('', composer);
    expect(quiet(send)).toBe(false);
    expect(quiet(arrive('Accept'))).toBe(true);
    expect(quiet(play)).toBe(false);
  });

  it('typed text beside a filled Request to listen: Send arrives blue-bordered, and the request that takes its place arrives filled', () => {
    const ask = arrive('Request to listen');
    const composer = document.createElement('footer');
    composer.setAttribute('data-testid', 'composer');
    call.appendChild(composer);
    const send = arrive('', composer);
    expect(quiet(send)).toBe(true);
    ask.remove();
    expect(quiet(arrive('Accept'))).toBe(false);
    expect(quiet(send)).toBe(true);
  });

  describe('scrolled out of its list', () => {
    const rect = (top: number, height: number) => () => ({ x: 0, y: top, top, left: 0, right: 100, bottom: top + height, width: 100, height }) as DOMRect;
    /** A list 100 px high with a button under its edge. */
    function below() {
      const list = document.createElement('div');
      list.style.overflowY = 'auto';
      Object.defineProperties(list, { scrollHeight: { value: 300 }, clientHeight: { value: 100 }, scrollWidth: { value: 100 }, clientWidth: { value: 100 } });
      list.getBoundingClientRect = rect(0, 100);
      call.appendChild(list);
      const el = button('In the list', list);
      el.getBoundingClientRect = rect(200, 40);
      return el;
    }

    it('it has the look it will arrive with before it is seen, so scrolling to it changes nothing', () => {
      arrive('First');
      const el = below();
      keeper.settle();
      expect(quiet(el)).toBe(true);
      el.getBoundingClientRect = rect(20, 40);
      keeper.settle();
      expect(quiet(el)).toBe(true);
    });

    it('it does not hold the fill: a button in view keeps it, and with none it is filled when it comes', () => {
      const el = below();
      keeper.settle();
      expect(quiet(el)).toBe(false);
      const seen = arrive('In view');
      expect(quiet(seen)).toBe(false);
      expect(quiet(el)).toBe(true);
      seen.remove();
      keeper.settle();
      expect(quiet(el)).toBe(false);
      el.getBoundingClientRect = rect(20, 40);
      keeper.settle();
      expect(quiet(el)).toBe(false);
    });

    it('the mark goes when the call screen does', () => {
      arrive('First');
      const el = below();
      keeper.settle();
      keeper.clear();
      expect(quiet(el)).toBe(false);
    });
  });

  it('a button that stops being filled loses the mark', () => {
    arrive('First');
    const later = arrive('Later');
    later.classList.remove('bg-blue-600');
    keeper.settle();
    expect(quiet(later)).toBe(false);
  });

  it('a button that turns filled while shown (End round at 10 of 10) counts as arriving then', () => {
    const endRound = button('End round', call, 'text-blue-700');
    keeper.settle();
    const other = arrive('Other');
    expect(quiet(other)).toBe(false);
    endRound.className = 'bg-blue-600';
    keeper.settle();
    expect(quiet(endRound)).toBe(true);
    expect(quiet(other)).toBe(false);
  });
});

describe('D110: the call screen runs it', () => {
  function Screen({ second }: { second: boolean }) {
    const ref = useRef<HTMLDivElement>(null);
    useOneFilled(ref);
    return (
      <div ref={ref}>
        <button type="button" className="bg-blue-600">First</button>
        {second && <button type="button" className="bg-blue-600">Second</button>}
      </div>
    );
  }

  it('a button rendered after another arrives blue-bordered', async () => {
    const view = render(<Screen second={false} />);
    view.rerender(<Screen second />);
    await waitFor(() => expect(quiet(view.getByText('Second'))).toBe(true));
    expect(quiet(view.getByText('First'))).toBe(false);
  });
});
