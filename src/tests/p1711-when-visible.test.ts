/**
 * P1711 (review round 11, GLM 4): `whenVisible` runs a one-off read now when the tab is visible, otherwise once when it
 * is shown, and its cancel stops a read still waiting. A hidden tab makes no requests (metered-services rule 3).
 * Control for the cancel: the same hidden-then-shown sequence without cancelling runs the read.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { whenVisible } from '@/lib/visible-poll';

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
};
const show = () => { setHidden(false); document.dispatchEvent(new Event('visibilitychange')); };

afterEach(() => setHidden(false));

describe('P1711 whenVisible', () => {
  it('visible: runs at once', () => {
    const fn = vi.fn();
    whenVisible(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('hidden: nothing until shown, then once, and never again on later changes', () => {
    setHidden(true);
    const fn = vi.fn();
    whenVisible(fn);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fn).not.toHaveBeenCalled();
    show();
    expect(fn).toHaveBeenCalledTimes(1);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    show();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('cancelled while hidden: showing the tab runs nothing', () => {
    setHidden(true);
    const fn = vi.fn();
    const cancel = whenVisible(fn);
    cancel();
    show();
    expect(fn).not.toHaveBeenCalled();
  });
});
