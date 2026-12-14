/**
 * The event card (16:9) and the link preview use the phone banner when there is one: the desktop
 * banner is a 5.6:1 strip, and cropping its middle cuts people out of a group photo.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { EventCard } from '@/app/prototypes/events/components/EventCard';
import type { EventWithHost } from '@/app/types';

const DESKTOP = 'https://example.com/desktop.jpg';
const PHONE = 'https://example.com/phone.jpg';

function cardImage(banners: Partial<EventWithHost>) {
  const event = {
    id: 'e1', slug: 'hike', title: 'Hike', description: '', datetime: '2099-12-27T01:45:00Z', durationMinutes: 60,
    timezone: 'Asia/Bangkok', location: 'Cafe', hostId: 'h1', status: 'upcoming', attendees: [], goingCount: 0,
    host: { id: 'h1', name: 'Host', slug: 'host' }, ...banners,
  } as unknown as EventWithHost;
  const { container } = render(<MemoryRouter><EventCard event={event} /></MemoryRouter>);
  return container.querySelector('[data-testid="event-card-banner"] img')?.getAttribute('src') ?? null;
}

describe('event card banner', () => {
  it('uses the phone banner when the event has one', () => {
    expect(cardImage({ bannerUrl: DESKTOP, bannerMobileUrl: PHONE })).toBe(PHONE);
  });
  it('keeps the desktop banner when there is no phone banner', () => {
    expect(cardImage({ bannerUrl: DESKTOP })).toBe(DESKTOP);
  });
  it('shows no image when the main banner was removed, even if a phone banner is left over', () => {
    expect(cardImage({ bannerMobileUrl: PHONE })).toBeNull();
  });
});

describe('event link preview image', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; });

  async function preview(row: Record<string, unknown>) {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => [{ title: 'Hike', description: 'd', location: 'x', ...row }] })) as unknown as typeof fetch;
    let body = '';
    const res = { setHeader: () => undefined, status: () => ({ send: (html: string) => { body = html; } }) } as unknown as VercelResponse;
    const { default: handler } = await import('../../api/og');
    await handler({ query: { path: '/events/hike-2099' } } as unknown as VercelRequest, res);
    return body;
  }

  it('uses the phone banner when the event has one', async () => {
    const html = await preview({ banner_url: DESKTOP, banner_mobile_url: PHONE });
    expect(html).toContain(PHONE);
    expect(html).not.toContain(DESKTOP);
  });
  it('keeps the desktop banner when there is no phone banner', async () => {
    expect(await preview({ banner_url: DESKTOP, banner_mobile_url: null })).toContain(DESKTOP);
  });
  it('ignores a leftover phone banner when the main banner was removed', async () => {
    expect(await preview({ banner_url: null, banner_mobile_url: PHONE })).not.toContain(PHONE);
  });
});
