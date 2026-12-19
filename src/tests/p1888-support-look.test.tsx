/** P1888: Support's rows look like a chat's, and what it recommends is drawn as cards (the member's own page only). */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ load: vi.fn(), story: vi.fn(), point: vi.fn(), chats: vi.fn(), open: vi.fn() }));
vi.mock('@/app/data/chat-ui-helpers', async (original) => ({ ...(await original<object>()), loadAttachment: h.load }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'admin', name: 'Admin', avatarUrl: 'https://example.com/admin.png' }, session: null, isLoading: false }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn(), track: vi.fn() } }));
vi.mock('@/app/data/support', async (original) => ({ ...(await original<object>()), listAdminSupportChats: h.chats, openAdminSupportChat: h.open }));
vi.mock('@/app/components/feed/feed-story-card', () => ({ FeedStoryCard: (p: object) => { h.story(p); return <p>story card</p>; } }));
vi.mock('@/app/components/feed/feed-point-card', () => ({ FeedPointCard: (p: object) => { h.point(p); return <p>point card</p>; } }));

import { CARD_TIMEOUT_MS } from '@/app/components/support/support-cards';
import { AdminSupportPage } from '@/app/pages/admin-support-page';
import { SupportMessageRow } from '@/app/components/support/support-messages';
import { splitLinks, supportCardLink, videoPicture } from '@/app/components/support/support-link-kind';
import type { SupportMessage } from '@/app/data/support';
import { SUPPORT_LINKS } from '../../supabase/functions/_shared/support-links.generated.ts';

const links = Object.entries(SUPPORT_LINKS);
const idsOf = (kind: string) => links.filter(([, l]) => supportCardLink(l)?.kind === kind).map(([id]) => id);
const [story, otherStory] = idsOf('story') as [string, string];
const video = idsOf('video')[0]!;
const point = { label: 'A belief', to: '/point/33333333-3333-4333-8333-333333333333' };
const message = (over: Partial<SupportMessage>): SupportMessage => ({ id: 'a', role: 'agent', body: 'Here.', links: [], offerTeam: false, clientId: null, state: null, startedAt: null, createdAt: '2026-01-01T10:00:00Z', ...over });
const draw = (m: SupportMessage, viewerId?: string) => render(<MemoryRouter><ol><SupportMessageRow message={m} author={{ name: 'Ann Lee', avatarUrl: 'https://example.com/ann.png' }} viewerId={viewerId} onRetry={viewerId ? vi.fn() : undefined} onAskTeam={viewerId ? vi.fn() : undefined} /></ol></MemoryRouter>);

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined); // everything counts as on screen; the off-screen case has its own test
  (SUPPORT_LINKS as Record<string, unknown>)['test-point'] = point;
  h.load.mockReset().mockImplementation(async (kind: string, id: string) => ({ kind, id, title: '', tags: [], linkedPoints: [{ id: 'p' }], [kind]: { id, videoUrl: 'https://www.youtube.com/watch?v=CljPsQeg0FU', videoQuotes: { quotes: [1] } } }));
  h.story.mockReset();
  h.point.mockReset();
});
afterEach(() => { delete (SUPPORT_LINKS as Record<string, unknown>)['test-point']; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('every video of the real guide has our own copy of its picture', () => {
  const ids = links.map(([, l]) => l).filter((l) => /youtu/.test(l.to)).map((l) => ({ to: l.to, id: supportCardLink(l)?.id }));
  expect(ids.length).toBeGreaterThan(0);
  for (const v of ids) expect(v.id && existsSync(join(process.cwd(), 'public', videoPicture(v.id))), v.to).toBe(true);
});

it('one card per kind in the order given, and the rest are buttons', () => {
  const of = (id: string) => SUPPORT_LINKS[id]!;
  const { cards, buttons } = splitLinks([of(video), of(story), of(otherStory), of('prepare')]);
  expect(cards.map((c) => c.kind)).toEqual(['video', 'story']);
  expect(buttons).toEqual([of(otherStory), of('prepare')]);
});

describe('the member’s own chat', () => {
  it('shows the cards, the public line once, and no link inside a story card to its video or points', async () => {
    draw(message({ links: [story, 'test-point', video, otherStory] }), 'u1');
    expect(await screen.findByText('story card')).toBeTruthy();
    expect(await screen.findByText('point card')).toBeTruthy();
    expect(screen.getAllByText('Your position on a point is public.')).toHaveLength(1);
    expect(screen.getByTestId('support-card-video').getAttribute('href')).toBe(SUPPORT_LINKS[video]!.to);
    expect(screen.getByRole('link', { name: SUPPORT_LINKS[otherStory]!.label })).toBeTruthy();
    expect(h.story.mock.lastCall![0]).toMatchObject({ story: { videoUrl: undefined, videoQuotes: undefined } });
    expect(h.story.mock.lastCall![0]).not.toHaveProperty('linkedPoints');
    expect(document.querySelector('img[src*="ytimg"], iframe')).toBeNull();
  });

  it.each([['is missing', async () => null], ['fails', async () => { throw new Error('x'); }]])('a story that %s becomes its button', async (_n, load) => {
    h.load.mockImplementation(load);
    draw(message({ links: [story] }), 'u1');
    expect((await screen.findByRole('link', { name: SUPPORT_LINKS[story]!.label })).getAttribute('href')).toBe(SUPPORT_LINKS[story]!.to);
    expect(screen.getByText('Here.')).toBeTruthy();
  });

  it('a story that does not answer in time, or offline, becomes its button', async () => {
    vi.useFakeTimers();
    h.load.mockImplementation(() => new Promise(() => {}));
    const first = draw(message({ links: [story] }), 'u1');
    expect(screen.queryByRole('link')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(CARD_TIMEOUT_MS); });
    expect(screen.getByRole('link', { name: SUPPORT_LINKS[story]!.label })).toBeTruthy();
    first.unmount();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    h.load.mockClear();
    draw(message({ links: [story] }), 'u1');
    expect(screen.getByRole('link', { name: SUPPORT_LINKS[story]!.label })).toBeTruthy();
    expect(h.load).not.toHaveBeenCalled();
  });

  it('reads nothing for a card that is not on screen', () => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    draw(message({ links: [story] }), 'u1');
    expect(h.load).not.toHaveBeenCalled();
  });

  it('a failed card joins the buttons, after the cards, and the next of its kind is not promoted', async () => {
    h.load.mockImplementation(async (kind: string, id: string) => (kind === 'story' ? null : { kind, id, title: '', tags: [], point: { id } }));
    draw(message({ links: [story, 'test-point', otherStory], offerTeam: true }), 'u1');
    const card = await screen.findByText('point card');
    const first = await screen.findByRole('link', { name: SUPPORT_LINKS[story]!.label });
    const second = screen.getByRole('link', { name: SUPPORT_LINKS[otherStory]!.label });
    expect(card.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.parentElement).toBe(second.parentElement);
    expect(first.parentElement).toBe(screen.getByRole('button', { name: 'Ask the team' }).parentElement);
    expect(h.story).not.toHaveBeenCalled();
  });

  it('a video whose picture does not arrive in time becomes its button, and one that arrived stays', async () => {
    vi.useFakeTimers();
    const slow = draw(message({ links: [video] }), 'u1');
    await act(async () => { await vi.advanceTimersByTimeAsync(CARD_TIMEOUT_MS); });
    expect(screen.queryByTestId('support-card-video')).toBeNull();
    slow.unmount();
    draw(message({ links: [video] }), 'u1');
    fireEvent.load(document.querySelector('img')!);
    await act(async () => { await vi.advanceTimersByTimeAsync(CARD_TIMEOUT_MS * 2); });
    expect(screen.getByTestId('support-card-video')).toBeTruthy();
  });

  it('a video whose picture cannot load becomes its button', () => {
    draw(message({ links: [video] }), 'u1');
    fireEvent.error(document.querySelector('img')!);
    expect(screen.queryByTestId('support-card-video')).toBeNull();
    expect(screen.getByRole('link', { name: SUPPORT_LINKS[video]!.label })).toBeTruthy();
  });

  it('a question shows the member’s name and time', () => {
    draw(message({ role: 'member', body: 'Hi', state: 'done' }), 'u1');
    expect(screen.getByText('Ann Lee')).toBeTruthy();
    expect(screen.getByTestId('support-row').textContent).toMatch(/\d:\d\d/);
  });
});

it('the team’s view has no cards, loads nothing and offers no retry', () => {
  draw(message({ links: [story, 'test-point', video], offerTeam: true }));
  expect(screen.getAllByRole('link')).toHaveLength(3);
  expect(screen.queryByRole('button')).toBeNull();
  expect(h.load).not.toHaveBeenCalled();
  draw(message({ id: 'q', role: 'member', body: 'Hi', state: 'failed' }));
  expect(screen.queryByRole('button')).toBeNull();
});

it('the team page shows the member’s name with initials, no picture, no card and nothing to send', async () => {
  h.chats.mockResolvedValue([{ ownerId: 'm1', name: 'Ann Lee', questions: 1, unanswered: 0, askedTeam: 0, lastAt: '2026-01-01T10:00:00Z' }]);
  h.open.mockResolvedValue([message({ id: 'q', role: 'member', body: 'Hi', state: 'failed' }), message({ links: [story, video], offerTeam: true })]);
  render(<MemoryRouter initialEntries={['/admin/support?member=m1']}><AdminSupportPage /></MemoryRouter>);
  expect(await screen.findByText('Here.')).toBeTruthy();
  expect(screen.getByText('AL')).toBeTruthy();
  expect(document.querySelector('img')).toBeNull();
  expect(screen.getByRole('link', { name: SUPPORT_LINKS[story]!.label })).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(h.load).not.toHaveBeenCalled();
});
