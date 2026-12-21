/**
 * P1857 round 7, D102: a watcher's round sheet on a phone lies over the call, so the stage is told how far it covers it
 * (`--sheet-over` on the screen), and keeps that much free at its bottom. The layout itself is measured in the round 7 walk;
 * this checks the number written and that it is cleared when the sheet closes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { useSheetOver } from '@/app/components/calls/room/use-sheet-over';

const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

class FakeObserver { observe() {} disconnect() {} unobserve() {} }

function Screen({ on }: { on: boolean }) {
  const sheet = useRef<HTMLElement>(null);
  useSheetOver(sheet, on);
  return (
    <div data-testid="root" style={{ position: 'fixed' }}>
      <div data-testid="call-stage-viewport" />
      <aside ref={sheet} data-testid="sheet" />
    </div>
  );
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('P1857 round 7, D102: the stage makes room for a watcher\'s round sheet', () => {
  it('writes how far the sheet covers the stage, and clears it when the sheet closes', () => {
    vi.stubGlobal('ResizeObserver', FakeObserver);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'sheet' ? rect(445, 643) : rect(0, 557);
    });
    const { getByTestId, rerender } = render(<Screen on={false} />);
    const root = getByTestId('root');
    const sheet = getByTestId('sheet');
    Object.defineProperty(sheet, 'offsetParent', { configurable: true, get: () => root });
    rerender(<Screen on />);
    expect(root.style.getPropertyValue('--sheet-over')).toBe('112px');
    rerender(<Screen on={false} />);
    expect(root.style.getPropertyValue('--sheet-over')).toBe('');
  });

  it('a sheet that ends above the stage\'s bottom... covers nothing when it starts below it', () => {
    vi.stubGlobal('ResizeObserver', FakeObserver);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'sheet' ? rect(600, 643) : rect(0, 557);
    });
    const { getByTestId, rerender } = render(<Screen on={false} />);
    Object.defineProperty(getByTestId('sheet'), 'offsetParent', { configurable: true, get: () => getByTestId('root') });
    rerender(<Screen on />);
    expect(getByTestId('root').style.getPropertyValue('--sheet-over')).toBe('0px');
  });
});
