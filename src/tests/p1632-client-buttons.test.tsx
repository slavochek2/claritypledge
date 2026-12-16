/**
 * P1632 section 2: every story button, drawn and pressed. The real press runs; only the database, the session and the page's own reads are answered here.
 * A started thread opens the Mirror; chat cards keep today's page and ask the server nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const rpc = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => {
  const rows: Record<string, unknown> = { then: (go: (r: unknown) => void) => go({ data: [], error: null, count: 0 }) };
  for (const k of ['select', 'eq', 'in', 'order', 'limit', 'not', 'is', 'neq', 'single', 'maybeSingle']) rows[k] = () => rows;
  return { supabase: { rpc, functions: { invoke: vi.fn(async () => ({ data: null, error: null })) }, auth: { getSession }, from: () => rows } };
});
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/app/components/seo', () => ({ SEO: () => null }));
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
vi.mock('@/app/hooks/useVerificationGate', () => ({ useVerificationGate: () => ({ checkVerified: () => true }) }));
vi.mock('@/app/contexts/agent-accounts-context', async (real) => ({
  ...(await real<object>()), useAgentAccountIds: () => ({ isAgentAccountId: () => false, operatorNameFor: () => null, isLoading: false }),
}));
vi.mock('@/app/components/shared/remove-position-dialog', () => ({
  RemovePositionDialog: () => null, useRemovePositionGuard: () => ({ dialogProps: {}, guardedRemovePosition: async () => undefined }),
}));
const stories = vi.hoisted(() => ({
  getPublicStoriesFeed: vi.fn(async () => []), getPointsForStories: vi.fn(async () => new Map()), getStoriesForPoints: vi.fn(async () => new Map()),
  getStoriesByAuthorWithPoints: vi.fn(), getStoryWithPoints: vi.fn(),
}));
vi.mock('@/app/data/stories-service', () => ({ storiesService: stories }));
vi.mock('@/app/data/stories-service-real', () => ({ resolveStorySlug: vi.fn(async (id: string) => id) }));
vi.mock('@/app/data/points-service', () => ({
  pointsService: {
    getPublicPointsFeed: vi.fn(async () => []), getPointsForProfileDisplay: vi.fn(async () => []), getPointsByValidator: vi.fn(async () => []),
    getPositionsForPoint: vi.fn(async () => []), getPositionCountsForPoints: vi.fn(async () => new Map()), getMyPositionsForPoints: vi.fn(async () => new Map()),
  },
}));
const profile = vi.hoisted(() => ({ id: 'user-id-1', slug: 'test-user', name: 'Test User', email: 'test@example.com', role: 'Engineer', isVerified: true, hasPledged: true, witnesses: [], reciprocations: 0 }));
vi.mock('@/app/data/api', () => ({ getProfileBySlug: vi.fn(async () => profile), getProfile: vi.fn(async () => profile), updateProfile: vi.fn(), createProfile: vi.fn() }));
vi.mock('@/app/data/calibration-service', () => ({
  calibrationService: { getCalibration: vi.fn(async () => ({ status: 'insufficient', sessionsCompleted: 0 })), getEarsCount: vi.fn(async () => 0) },
}));
vi.mock('@/app/data/agreements-service', () => ({ agreementsService: { getAgreementsForProfile: vi.fn(async () => []) } }));
vi.mock('@/app/data/badge-service', () => ({ badgeService: { getBadgeCount: vi.fn(async () => 0) } }));
const getDoc = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/docs-service', () => ({ docsService: { getDoc } }));
const loadAttachment = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/chat-ui-helpers', async (real) => ({ ...(await real<object>()), loadAttachment }));
const loadLinkCard = vi.hoisted(() => vi.fn());
vi.mock('@/app/pages/chat/link-card-cache', () => ({ loadLinkCard }));
const readRoundPoint = vi.hoisted(() => vi.fn());
vi.mock('@/app/pages/chat/call/listening-round-point-read', () => ({ readRoundPoint }));

import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { PointCardWithLinks } from '@/app/components/social/point-card-with-links';
import { StoryCardDetail } from '@/app/components/social/StoryCardDetail';
import { StoryCardWithLinks } from '@/app/components/social/story-card-with-links';
import { AttachmentCard, HIDE_CARD_CHROME } from '@/app/pages/chat/AttachmentCard';
import { ChatLinkCard } from '@/app/pages/chat/ChatLinkCard';
import { ShareableCard } from '@/app/pages/chat/ShareableCard';
import { ListeningRoundPointCard } from '@/app/pages/chat/call/ListeningRoundPointCard';
import { DocDetailPage } from '@/app/pages/doc-detail-page';
import { FeedPage } from '@/app/pages/feed-page';
import { PointDetailFooter } from '@/app/pages/PointDetailFooter';
import { ProfilePageV2 } from '@/app/pages/profile-page-v2';
import { StoryDetailPage } from '@/app/pages/story-detail-page';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { resetClarifyAvailability, seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { supabase } from '@/lib/supabase';
import type { PointWithUserPosition, StoryWithAuthor } from '@/app/types';

const ME = 'user-id-1';
const SID = '11111111-2222-3333-4444-555555555555';
const DOC = '21111111-2222-3333-4444-555555555555';
const counts = { strongly_agree: 0, agree: 1, somewhat_agree: 0, unsure: 0, somewhat_disagree: 0, disagree: 0, strongly_disagree: 0 };
const point = (over: object = {}) => ({ id: 'p', statement: 'A point', tags: [], visibility: 'public', positionCounts: counts, totalPositions: 1, userPosition: { position: 'agree' }, ...over }) as unknown as PointWithUserPosition;
const story = (over: object = {}) => ({
  id: SID, authorId: ME, authorName: 'Test User', authorSlug: 'test-user', content: 'A story', text: 'A story', visibility: 'public', currentVersion: 1, understoodCount: 0,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', tags: [], systemTags: [], points: [], linkedPointIds: [], ...over,
}) as unknown as StoryWithAuthor;
const protoPoint = { id: 'p', text: 'A point', createdAt: '2026-01-01T00:00:00Z', positions: { [ME]: { position: 'agree', userId: ME } }, linkedStoryIds: [], visibility: 'public' } as never;
const mine = new Map([['p', { id: 'x', pointId: 'p', userId: ME, position: 'agree', createdAt: '', updatedAt: '' }]]) as never;
const detail = (over: object = {}) => <StoryCardDetail story={story()} linkedPoints={[{ id: 'p', statement: 'A point', tags: [], systemTags: [], visibility: 'public' }] as never} positionCounts={new Map([['p', counts]]) as never} userPositions={mine} currentUserId={ME} isDetailView {...over} />;
const author = { id: ME, name: 'Test User' } as never;
const withLinks = (over: object = {}) => <StoryCardWithLinks story={story() as never} author={author} linkedPoints={[protoPoint]} currentUserId={ME} isDetailView {...over} />;

function Where() { const l = useLocation(); return <p data-testid="at">{`${l.pathname}${l.search}`}</p>; }
const at = () => screen.getByTestId('at').textContent;
/** `path`: the page is drawn at its own route; without it the card is on a plain page. */
const draw = (ui: ReactNode, entry = '/here', path = '/here') => render(
  <MemoryRouter initialEntries={[entry]}><Routes><Route path={path} element={ui} /><Route path="*" element={null} /></Routes><Where /></MemoryRouter>,
);
const started = () => rpc.mock.calls.filter((c) => c[0] === 'clarify_start_story').map((c) => c[1] as Record<string, unknown>);
const ADD_STORY = /Add a story/;
const ADD_POINT = 'Add a point to this story';
const button = (name: string | RegExp) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  localStorage.clear();
  vi.stubGlobal('IntersectionObserver', undefined); // a link card then counts as on screen
  auth.value = { user: { id: ME, name: 'Test User', isVerified: true }, session: { user: { id: ME } }, sessionChecked: true, isLoading: false };
  getSession.mockResolvedValue({ data: { session: { user: { id: ME } } } });
  seedClarifyAvailability(true);
  rpc.mockImplementation(async (name: string) => ({ data: name === 'clarify_start_story' ? { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' } : [], error: null }));
  stories.getStoryWithPoints.mockResolvedValue(story() as never);
  stories.getStoriesByAuthorWithPoints.mockResolvedValue([story()] as never);
  getDoc.mockResolvedValue({ doc: { id: DOC, owner_id: ME, title: 'A doc', visibility: 'private', has_sent_letters: false }, stories: [] });
});
afterEach(cleanup);

describe('section 2: the button opens the Mirror', () => {
  const FOR_POINT = { p_kind: 'for_point', p_point: 'p' };
  const FOR_STORY = { p_kind: 'for_story', p_story: SID };
  const rows: [string, ReactNode, string | RegExp, Record<string, unknown>][] = [
    ['feed card, add a story', <FeedPointCard point={point()} linkedStories={[]} />, ADD_STORY, FOR_POINT],
    ['event page card, add a story', <FeedPointCard point={point()} linkedStories={[]} surface="stake" />, ADD_STORY, FOR_POINT],
    ['point card in a profile list', <PointCardWithLinks point={protoPoint} currentUserId={ME} profileOwner={{ id: 'other', name: 'Other', position: 'disagree' }} viewerStoryCount={0} shareSurface="profile" />, ADD_STORY, FOR_POINT],
    ['the point page', <PointDetailFooter point={{ id: 'p', statement: 'A point', visibility: 'public' }} signedIn hasOwnStory={false} />, ADD_STORY, FOR_POINT],
    ['a point inside a story card', withLinks({ story: story({ authorId: 'other' }) }), 'Add a story for this point', FOR_POINT],
    ['a point inside a story card, with a story already', withLinks({ story: story({ authorId: 'other' }), viewerStoriesPerPoint: new Map([['p', 1]]) }), '+ Add a story', FOR_POINT],
    ['own story on the feed, add a point', <FeedStoryCard story={story()} linkedPoints={[]} currentUserId={ME} />, ADD_POINT, FOR_STORY],
    ['own story card, add a point', withLinks(), ADD_POINT, FOR_STORY],
    ['own story page card, add a point', detail(), ADD_POINT, FOR_STORY],
  ];
  it.each(rows)('%s', async (_name, ui, name, args) => {
    draw(ui);
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain('clarify_start_story');
    fireEvent.click(await button(name));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()).toHaveLength(1);
    expect(started()[0]).toMatchObject(args);
  });
  it('Share a Story on the feed', async () => {
    draw(<FeedPage />, '/feed', '/feed');
    fireEvent.click(await screen.findByRole('link', { name: 'Share a Story' }));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()[0]).toMatchObject({ p_kind: 'story' });
  });
  it('Share a Story on the feed keeps its link for a click that opens a new tab', async () => {
    draw(<FeedPage />, '/feed', '/feed');
    const link = await screen.findByRole('link', { name: 'Share a Story' });
    expect(link.getAttribute('href')).toBe('/create');
    fireEvent.click(link, { metaKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(started()).toHaveLength(0);
  });
  it('a story on the profile: its add-a-point button', async () => {
    draw(<ProfilePageV2 />, '/p/test-user', '/p/:id');
    fireEvent.click(await button(ADD_POINT));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()[0]).toMatchObject(FOR_STORY);
  });
  it('the create-story button on the profile', async () => {
    stories.getStoriesByAuthorWithPoints.mockResolvedValue([]);
    draw(<ProfilePageV2 />, '/p/test-user', '/p/:id');
    fireEvent.click(await button(/story/i));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()[0]).toMatchObject({ p_kind: 'story' });
  });
  it('the add-a-point button on the story page, and its own form when drafting is off', async () => {
    draw(<StoryDetailPage />, `/story/${SID}`, '/story/:id');
    fireEvent.click(await button(ADD_POINT));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()[0]).toMatchObject(FOR_STORY);
    cleanup();
    rpc.mockClear();
    seedClarifyAvailability(false);
    draw(<StoryDetailPage />, `/story/${SID}`, '/story/:id');
    const boxes = screen.queryAllByRole('textbox').length;
    fireEvent.click(await button(ADD_POINT));
    await waitFor(() => expect(screen.queryAllByRole('textbox').length).toBeGreaterThan(boxes));
    expect(at()).toBe(`/story/${SID}`);
    expect(started()).toHaveLength(0);
  });
  it('the story button on a doc', async () => {
    const user = userEvent.setup();
    draw(<DocDetailPage />, `/d/${DOC}`, '/d/:docId');
    await user.click(await button('Compose'));
    await user.click(await screen.findByRole('menuitem', { name: /Share a story/ }));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(started()[0]).toMatchObject({ p_kind: 'for_doc', p_doc: DOC });
  });
});

describe('a button that stays away stays away', () => {
  const none = () => {
    expect(screen.queryByRole('button', { name: ADD_STORY })).toBeNull();
    expect(screen.queryByRole('button', { name: ADD_POINT })).toBeNull();
  };
  it.each<[string, ReactNode]>([
    ['compact point card', <FeedPointCard point={point()} linkedStories={[]} compact />],
    ['compact story card', <FeedStoryCard story={story()} linkedPoints={[]} currentUserId={ME} compact />],
    ['a learning screen (decideOnly)', <FeedPointCard point={point()} linkedStories={[]} decideOnly />],
    ['a point with an own story', <FeedPointCard point={point()} linkedStories={[story()]} />],
    ['a point with no position', <FeedPointCard point={point({ userPosition: null })} linkedStories={[]} />],
    ['a point inside a story page card (the card always hides it there)', detail({ story: story({ authorId: 'other' }) })],
    ['another person\'s story',<FeedStoryCard story={story({ authorId: 'other' })} linkedPoints={[]} currentUserId={ME} />],
    ['the point page with an own story', <PointDetailFooter point={{ id: 'p', statement: 'A point', visibility: 'public' }} signedIn hasOwnStory />],
  ])('%s', (_name, ui) => { draw(ui); none(); });
  it('shareOnly: a public point keeps its menu, a private one has none', () => {
    draw(<FeedPointCard point={point()} linkedStories={[]} shareOnly />);
    expect(screen.getByRole('button', { name: /More actions/ })).toBeTruthy();
    cleanup();
    draw(<FeedPointCard point={point({ visibility: 'private' })} linkedStories={[]} shareOnly />);
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
  });
});

describe('unchanged: chat cards and canvases', () => {
  const stays = async (path: string) => {
    await waitFor(() => expect(at()).toBe(path));
    await new Promise((r) => setTimeout(r, 20));
    expect(started()).toHaveLength(0);
  };
  it('a story attached to a message', async () => {
    loadAttachment.mockResolvedValue({ kind: 'story', story: story(), linkedPoints: [], title: 'x' });
    draw(<AttachmentCard kind="story" id={SID} viewerId={ME} />);
    const add = await button(ADD_POINT);
    expect((screen.getByTestId('attachment-story')).className).toBe(`mt-1 w-full max-w-md ${HIDE_CARD_CHROME}`);
    fireEvent.click(add);
    await stays(`/story/${SID}?addPoint=true`);
  });
  it('a story whose address is in a message', async () => {
    loadLinkCard.mockResolvedValue({ kind: 'story', item: { kind: 'story', story: story(), linkedPoints: [], title: 'x' } });
    draw(<ChatLinkCard body={`https://claritypledge.com/story/${SID}`} viewerId={ME} />);
    fireEvent.click(await button(ADD_POINT));
    await stays(`/story/${SID}?addPoint=true`);
  });
  // decision 31 (founder): a chat point card's "+ Add a story" is the feed card's, so these two left the "unchanged" list
  it('a private point: a reader who cannot write here presses as the feed card does, and the server\'s "unverified" opens today\'s page', async () => {
    auth.value = { ...auth.value, user: { id: ME, name: 'Test User', isVerified: false } };
    rpc.mockImplementation(async (name: string) => ({ data: name === 'clarify_start_story' ? { status: 'unverified' } : [], error: null }));
    loadAttachment.mockResolvedValue({ kind: 'point', point: point({ visibility: 'private' }), title: 'x' });
    draw(<AttachmentCard kind="point" id="p" viewerId={ME} conversationId="c" messageId="m1" />);
    fireEvent.click(await button(ADD_STORY));
    await waitFor(() => expect(at()).toBe('/create?pointId=p'));
    expect(started()).toEqual([expect.objectContaining({ p_kind: 'for_point', p_point: 'p' })]);
  });
  it('a private point: a verified reader opens the Mirror beside the page they are on, with the point as the fixed partner, not the card\'s own box', async () => {
    loadAttachment.mockResolvedValue({ kind: 'point', point: point({ visibility: 'private' }), title: 'x' });
    draw(<AttachmentCard kind="point" id="p" viewerId={ME} conversationId="c" messageId="m1" />);
    fireEvent.click(await button(ADD_STORY));
    await waitFor(() => expect(at()).toBe('/here?clarify=r'));
    expect(started()).toEqual([expect.objectContaining({ p_kind: 'for_point', p_point: 'p' })]);
    expect(screen.queryByTestId('canvas-add-story-dialog')).toBeNull();
  });
  it('a public point attached or linked, and the round\'s point: no story button, as before', async () => {
    loadAttachment.mockResolvedValue({ kind: 'point', point: point(), title: 'x' });
    loadLinkCard.mockResolvedValue({ kind: 'point', item: { kind: 'point', point: point(), title: 'x' } });
    readRoundPoint.mockResolvedValue({ point: point(), owner: null });
    draw(<><AttachmentCard kind="point" id="p" viewerId={ME} /><ChatLinkCard body={`https://claritypledge.com/point/${SID}`} viewerId={ME} /><ListeningRoundPointCard pointId="p" viewerId={ME} ownerId={null} fallbackText={null} /></>);
    await waitFor(() => expect(screen.getAllByTestId('feed-point-card-p')).toHaveLength(3));
    expect(screen.queryByRole('button', { name: ADD_STORY })).toBeNull();
  });
  it('the attach picker\'s card is inert and offers nothing', () => {
    draw(<><ShareableCard item={{ kind: 'point', point: point(), title: 'x' } as never} /><ShareableCard item={{ kind: 'story', story: story(), title: 'x' } as never} /></>);
    for (const kind of ['point', 'story']) expect(screen.getByTestId(`attach-card-${kind}`).hasAttribute('inert')).toBe(true);
    expect(screen.queryByRole('button', { name: /Add a/ })).toBeNull();
  });
  it('a canvas card opens the canvas\'s own box', async () => {
    const box = vi.fn();
    draw(<FeedPointCard point={point()} linkedStories={[]} surface="canvas" owner={{ id: 'other', name: 'Other', isAgent: false } as never} onAddStory={box} />);
    fireEvent.click(await button(ADD_STORY));
    expect(box).toHaveBeenCalledTimes(1);
    await stays('/here');
  });
});

// Acceptance Criteria, Buttons: "A chat-bound story shows no '+ Add a point'". A story bound to a chat card (P1631) can never have a second point.
// Only a private story can be bound, so only the author's own private story asks the server (my_chat_bound_story_ids); nothing else makes a request.
describe('a story bound to a chat card shows no "+ Add a point"', () => {
  const boundIs = (ids: string[]) => rpc.mockImplementation(async (name: string) => ({
    data: name === 'my_chat_bound_story_ids' ? ids : name === 'clarify_start_story' ? { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' } : [], error: null,
  }));
  const asked = () => rpc.mock.calls.filter((c) => c[0] === 'my_chat_bound_story_ids').length;
  const cards: [string, (s: object) => ReactNode][] = [
    ['the story page card', (s) => detail({ story: story(s) })],
    ['a story card with links', (s) => withLinks({ story: story(s) as never })],
  ];
  it.each(cards)('%s: a bound private story shows no button once the server answers', async (_n, ui) => {
    boundIs([SID]);
    draw(ui({ visibility: 'private' }));
    await waitFor(() => expect(asked()).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0)); // the answer is applied
    expect(screen.queryByRole('button', { name: ADD_POINT })).toBeNull();
  });
  it.each(cards)('%s CONTROL: a private story that is not bound shows the button', async (_n, ui) => {
    boundIs(['another-story']);
    draw(ui({ visibility: 'private' }));
    expect(await button(ADD_POINT)).toBeTruthy();
    expect(asked()).toBe(1);
  });
  it.each(cards)('%s: a read that throws counts as "not bound": the button shows (the server still refuses a bound story)', async (_n, ui) => {
    rpc.mockImplementation(async (name: string) => {
      if (name === 'my_chat_bound_story_ids') throw new Error('network down');
      return { data: [], error: null };
    });
    draw(ui({ visibility: 'private' }));
    expect(await button(ADD_POINT)).toBeTruthy();
  });
  it.each(cards)('%s: a public story shows the button and asks nothing', async (_n, ui) => {
    boundIs([SID]);
    draw(ui({ visibility: 'public' }));
    expect(await button(ADD_POINT)).toBeTruthy();
    expect(asked()).toBe(0);
  });
  it.each(cards)('%s: another person\'s private story shows no button and asks nothing', async (_n, ui) => {
    boundIs([]);
    draw(ui({ visibility: 'private', authorId: 'other' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole('button', { name: ADD_POINT })).toBeNull();
    expect(asked()).toBe(0);
  });
});

// Acceptance Criteria, Buttons: "With drafting off, each of those buttons opens today's page. Loading a page with these buttons makes no extra request."
describe('drafting off, and nothing asked at load', () => {
  const TODAY_POINT = '/create?pointId=p';
  const TODAY_STORY = `/story/${SID}?addPoint=true`;
  const cards: [string, () => ReactNode, string | RegExp, string][] = [
    ['feed card, add a story', () => <FeedPointCard point={point()} linkedStories={[]} />, ADD_STORY, TODAY_POINT],
    ['event page card, add a story', () => <FeedPointCard point={point()} linkedStories={[]} surface="stake" />, ADD_STORY, TODAY_POINT],
    ['point card in a profile list', () => <PointCardWithLinks point={protoPoint} currentUserId={ME} profileOwner={{ id: 'other', name: 'Other', position: 'disagree' }} viewerStoryCount={0} shareSurface="profile" />, ADD_STORY, TODAY_POINT],
    ['the point page', () => <PointDetailFooter point={{ id: 'p', statement: 'A point', visibility: 'public' }} signedIn hasOwnStory={false} />, ADD_STORY, TODAY_POINT],
    ['own story on the feed, add a point', () => <FeedStoryCard story={story()} linkedPoints={[]} currentUserId={ME} />, ADD_POINT, TODAY_STORY],
    ['own story card, add a point', () => withLinks(), ADD_POINT, TODAY_STORY],
  ];
  const invoked = () => (supabase.functions.invoke as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => c[0] === 'clarify-draft').length;
  const clarifyRpcs = () => rpc.mock.calls.map((c) => c[0] as string).filter((n) => n.startsWith('clarify'));

  it.each(cards)('%s: drafting off opens today\'s page and starts nothing', async (_n, ui, name, today) => {
    seedClarifyAvailability(false);
    draw(ui());
    fireEvent.click(await button(name));
    await waitFor(() => expect(at()).toBe(today));
    expect(started()).toHaveLength(0);
  });
  it('a story on the profile: drafting off opens today\'s add-a-point form', async () => {
    seedClarifyAvailability(false);
    draw(<ProfilePageV2 />, '/p/test-user', '/p/:id');
    fireEvent.click(await button(ADD_POINT));
    await waitFor(() => expect(at()).toBe(TODAY_STORY));
    expect(started()).toHaveLength(0);
  });
  it('the create-story button on the profile: drafting off opens /create', async () => {
    seedClarifyAvailability(false);
    stories.getStoriesByAuthorWithPoints.mockResolvedValue([]);
    draw(<ProfilePageV2 />, '/p/test-user', '/p/:id');
    fireEvent.click(await button(/story/i));
    await waitFor(() => expect(at()).toBe('/create'));
    expect(started()).toHaveLength(0);
  });
  it('the story button on a doc: drafting off opens /create with the doc', async () => {
    seedClarifyAvailability(false);
    const user = userEvent.setup();
    draw(<DocDetailPage />, `/d/${DOC}`, '/d/:docId');
    await user.click(await button('Compose'));
    await user.click(await screen.findByRole('menuitem', { name: /Share a story/ }));
    await waitFor(() => expect(at()).toMatch(new RegExp(`^/create\\?docId=${DOC}`)));
    expect(started()).toHaveLength(0);
  });
  it('Share a Story on the feed: drafting off opens /create', async () => {
    seedClarifyAvailability(false);
    draw(<FeedPage />, '/feed', '/feed');
    fireEvent.click(await screen.findByRole('link', { name: 'Share a Story' }));
    await waitFor(() => expect(at()).toBe('/create'));
    expect(started()).toHaveLength(0);
  });

  it.each(cards)('%s: drawing the button asks nothing; the press asks once', async (_n, ui, name) => {
    resetClarifyAvailability();
    (supabase.functions.invoke as unknown as { mockResolvedValue: (v: unknown) => void }).mockResolvedValue({ data: { enabled: true }, error: null });
    draw(ui());
    await button(name);
    await new Promise((r) => setTimeout(r, 30));
    expect(invoked(), 'no availability check at load').toBe(0);
    expect(clarifyRpcs(), 'no Clarify call at load').toEqual([]);
    fireEvent.click(await button(name));
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(invoked(), 'the press asks once').toBe(1);
  });
});
