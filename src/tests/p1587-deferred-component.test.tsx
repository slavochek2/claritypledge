/**
 * P1587: parts of the frame (call screen, links sheet, install steps) load after the app opens through
 * useDeferredComponent. A failed download must never leave a dead button, and online it must offer the new version
 * (the installed app opened an old version whose files a deploy removed).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import type { ComponentType } from 'react';
import { useDeferredComponent } from '@/app/hooks/use-deferred-component';
import { APP_STALE_FILE_EVENT } from '@/lib/app-update-check';

const Part: ComponentType = () => <p>loaded part</p>;

function Host({ load, now }: { load: () => Promise<{ default: ComponentType }>; now?: boolean }) {
  const C = useDeferredComponent(load, { now });
  return C ? <C /> : <p>nothing yet</p>;
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useDeferredComponent', () => {
  it('loads at once when asked for (now), and draws the part', async () => {
    const load = vi.fn(async () => ({ default: Part }));
    render(<Host load={load} now />);
    expect(await screen.findByText('loaded part')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads after the page has loaded even when nobody asked', async () => {
    const load = vi.fn(async () => ({ default: Part }));
    render(<Host load={load} />);
    expect(await screen.findByText('loaded part', {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('online, a failed download offers the new version', async () => {
    const stale = vi.fn();
    window.addEventListener(APP_STALE_FILE_EVENT, stale);
    const load = vi.fn(async (): Promise<{ default: ComponentType }> => { throw new Error('Failed to fetch dynamically imported module'); });
    render(<Host load={load} now />);
    await flush();
    expect(stale).toHaveBeenCalledTimes(1);
    expect(screen.getByText('nothing yet')).toBeInTheDocument();
    window.removeEventListener(APP_STALE_FILE_EVENT, stale);
  });

  it('offline, a failed download offers nothing (the tap would open the same version)', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const stale = vi.fn();
    window.addEventListener(APP_STALE_FILE_EVENT, stale);
    render(<Host load={async () => { throw new Error('offline'); }} now />);
    await flush();
    expect(stale).not.toHaveBeenCalled();
    window.removeEventListener(APP_STALE_FILE_EVENT, stale);
  });

  it('a tap after a failed download tries again, so the button is never dead', async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('network blip');
      return { default: Part };
    });
    const { rerender } = render(<Host load={load} now={false} />);
    // The quiet preload after the page load fails.
    await act(async () => { await new Promise(r => setTimeout(r, 2500)); });
    expect(load).toHaveBeenCalledTimes(1);
    fail = false;
    rerender(<Host load={load} now />);
    expect(await screen.findByText('loaded part')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('the connection coming back tries again', async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new Error('offline');
      return { default: Part };
    });
    render(<Host load={load} now />);
    await flush();
    fail = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByText('loaded part')).toBeInTheDocument();
  });

  it('a failed download is tried again on its own, so one dropped request does not lose the part for the visit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let calls = 0;
      const load = vi.fn(async () => {
        calls += 1;
        if (calls === 1) throw new Error('connection reset');
        return { default: Part };
      });
      render(<Host load={load} now />);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      expect(load).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(load).toHaveBeenCalledTimes(2);
      expect(screen.getByText('loaded part')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a download that never answers counts as failed after the deadline, and is tried again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let calls = 0;
      const load = vi.fn(() => {
        calls += 1;
        return calls === 1 ? new Promise<{ default: ComponentType }>(() => {}) : Promise.resolve({ default: Part });
      });
      render(<Host load={load} now />);
      await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
      expect(load).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000 + 2_000); });
      expect(load).toHaveBeenCalledTimes(2);
      expect(screen.getByText('loaded part')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a part already asked for loads in a hidden tab; a preload waits for the tab to be shown', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const asked = vi.fn(async () => ({ default: Part }));
    render(<Host load={asked} now />);
    expect(await screen.findByText('loaded part')).toBeInTheDocument();
    const preload = vi.fn(async () => ({ default: Part }));
    render(<Host load={preload} />);
    await act(async () => { await new Promise(r => setTimeout(r, 2500)); });
    expect(preload).not.toHaveBeenCalled();
  });
});
