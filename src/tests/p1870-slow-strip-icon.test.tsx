/**
 * P1870 C: the slow strip stops looking like an outage. "Saved copy · updating…" (slow, not down) shows no icon;
 * "Offline · saved copy…" and "Offline" keep the wifi-off icon. [FOUNDER DECISION: no icon on the slow state.]
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const { stripText } = vi.hoisted(() => ({ stripText: { value: null as string | null } }));
vi.mock('@/app/contexts/offline-status-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/offline-status-context')>()),
  useOfflineStripText: () => stripText.value,
}));
vi.mock('@/app/components/offline/offline-strip-episodes', () => ({ useOfflineStripEpisode: () => {} }));

import { OfflineStrip } from '@/app/components/offline/offline-strip';
import { STRIP_OFFLINE_TEXT, STRIP_SLOW_TEXT, stripCachedText } from '@/app/contexts/offline-status-context';

const icon = () => screen.getByTestId('offline-strip').querySelector('svg');

describe('the offline strip\'s icon (P1870 C)', () => {
  afterEach(cleanup);

  it('slow: the text as P1337 wrote it, and no icon', () => {
    stripText.value = STRIP_SLOW_TEXT;
    render(<OfflineStrip />);
    expect(screen.getByTestId('offline-strip').textContent).toBe('Saved copy · updating…');
    expect(icon()).toBeNull();
  });

  it.each([
    ['offline', STRIP_OFFLINE_TEXT],
    ['offline with a saved copy', stripCachedText('5 min ago')],
    ['offline with a fresh saved copy', stripCachedText('just now')],
  ])('%s: keeps the wifi-off icon', (_state, text) => {
    stripText.value = text;
    render(<OfflineStrip />);
    expect(screen.getByTestId('offline-strip').textContent).toBe(text);
    expect(icon()?.getAttribute('class')).toContain('lucide-wifi-off');
  });

  it('nothing to say: no strip', () => {
    stripText.value = null;
    render(<OfflineStrip />);
    expect(screen.queryByTestId('offline-strip')).toBeNull();
  });
});
