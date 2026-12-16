/** P1632: the story card, Publish, the tick list, the composer, the upload, and the story buttons' press. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { readFileSync } from 'node:fs';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession } } }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
const auth = vi.hoisted(() => ({ user: { id: 'user-id-1', name: 'Ada', email: 'test@example.com' } as object | null }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: auth.user, session: null, sessionChecked: true }) }));
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));
const cardOf = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/chat-ui-helpers', async () => ({ ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')), loadAttachment: async (...a: unknown[]) => { cardOf(...a); return null; } }));
const nav = vi.hoisted(() => vi.fn());
vi.mock('@/app/pages/chat/chat-hooks', async () => ({ ...(await vi.importActual<object>('@/app/pages/chat/chat-hooks')), useChatNavigate: () => nav }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import { ClarifyStoryCard, StoryPublishRow, TickList } from '@/app/pages/chat/ClarifyStoryTurns';
import { ClarifyUpload } from '@/app/pages/chat/ClarifyUpload';
import { resetClarifyRuns, runOffer } from '@/app/pages/chat/clarify-run';
import { seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { TodaysStoryPage, writeMyselfHref } from '@/app/pages/chat/clarify-story-start';
import { useStartStory } from '@/app/pages/chat/use-start-story';
import type { StoryStart } from '@/app/data/clarify-story-service';
import * as copy from '@/app/pages/chat/clarify-copy';

const story = (over: Record<string, unknown> = {}): ClarifyDraft => mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words #st1', story_tags: ['st1'], visibility: 'private', is_latest_story: true, ...over })!;
const calls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name);
const sent = (name: string) => calls(name)[0]?.[1];
const draw = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  localStorage.clear();
  getSession.mockImplementation(async () => ({ data: { session: auth.user ? { user: auth.user } : null } }));
  auth.user = { id: 'user-id-1', name: 'Ada', email: 'test@example.com' };
  rpc.mockResolvedValue({ data: { status: 'ok' }, error: null });
  invoke.mockResolvedValue({ data: { state: 'done', draft_id: 'd' }, error: null });
});
afterEach(cleanup);

describe('story card', () => {
  const card = (over = {}) => draw(<ClarifyStoryCard draft={story(over)} userId="user-id-1" onChanged={() => undefined} />);
  it('shows the words without the tag, edit and delete', () => {
    card();
    expect(screen.getByTestId('clarify-story-text').textContent).toBe('My words');
    expect(screen.getByLabelText('Edit story')).toBeTruthy();
    expect(screen.getByLabelText('Delete story')).toBeTruthy();
  });
  it('an earlier version has no edit; a published one has neither', () => {
    card({ is_latest_story: false });
    expect(screen.getByTestId('clarify-earlier')).toHaveTextContent(copy.EARLIER_LABEL);
    expect(screen.queryByLabelText('Edit story')).toBeNull();
    cleanup();
    card({ story_published: true, published_story_id: 'x' });
    expect(screen.queryByLabelText('Delete story')).toBeNull();
  });
  it('says when the partner is gone and when the story was deleted', () => {
    card({ partner_gone: true });
    expect(screen.getByTestId('clarify-partner-gone')).toBeTruthy();
    cleanup();
    card({ story_published: true });
    expect(screen.getByTestId('clarify-story-deleted')).toBeTruthy();
  });
  it('a locked visibility is a plain label', () => {
    card({ visibility_locked: true });
    expect(screen.getByTestId('clarify-visibility-locked')).toBeTruthy();
  });
  it('an edit is saved, and one with only tags is not', async () => {
    card();
    fireEvent.click(screen.getByLabelText('Edit story'));
    const box = screen.getByTestId('clarify-story-editor-text');
    fireEvent.change(box, { target: { value: '#st1' } });
    fireEvent.click(screen.getByTestId('clarify-story-editor-save'));
    expect(screen.getByRole('alert').textContent).toBe(copy.STORY_TAGS_ONLY_TEXT);
    fireEvent.change(box, { target: { value: 'New words' } });
    await act(async () => { fireEvent.click(screen.getByTestId('clarify-story-editor-save')); });
    expect(calls('clarify_story_edit')).toEqual([['clarify_story_edit', { p_draft: 's', p_text: 'New words' }]]);
  });
});

describe('publish', () => {
  const row = (over = {}, onChanged = vi.fn()) => { draw(<StoryPublishRow draft={story(over)} all={[]} userId="user-id-1" onChanged={onChanged} />); return onChanged; };
  const press = () => act(async () => { fireEvent.click(screen.getByTestId('clarify-publish-s')); });
  it('a private story publishes at once and counts no text', async () => {
    rpc.mockResolvedValue({ data: { status: 'published', story_id: 'x', linked: false }, error: null });
    const changed = row();
    await press();
    expect(sent('clarify_story_publish')).toMatchObject({ p_visibility: 'private', p_warning_ack: false, p_expected_text: 'My words #st1' });
    expect(changed).toHaveBeenCalled();
    expect(track.mock.calls.map((c) => c[0])).toEqual(['story_created', 'story_saved', 'clarify_draft_published']);
    expect(JSON.stringify(track.mock.calls)).not.toContain('My words');
  });
  it('a public story asks first; Go back publishes nothing', async () => {
    row({ visibility: 'public' });
    await press();
    expect(screen.getByText(copy.STORY_WARNING_TITLE)).toBeTruthy();
    fireEvent.click(screen.getByText(copy.GO_BACK_LABEL));
    expect(calls('clarify_story_publish')).toHaveLength(0);
  });
  it('a gone partner reloads with no toast and the next Publish is a fresh call', async () => {
    rpc.mockResolvedValueOnce({ data: { status: 'refused', code: 'partner_gone' }, error: null }).mockResolvedValue({ data: { status: 'published', story_id: 'x' }, error: null });
    const changed = row();
    await press();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(toastFn).not.toHaveBeenCalled();
    await press();
    expect(calls('clarify_story_publish')).toHaveLength(2);
  });
  it('a repeated answer counts no second story; an offer that is queued runs once', async () => {
    rpc.mockResolvedValue({ data: { status: 'already', story_id: 'x', offer: { kind: 'point', draft_id: 'd9', state: 'queued' } }, error: null });
    row();
    await press();
    expect(track.mock.calls.map((c) => c[0])).not.toContain('story_created');
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('an existing story is said in place of Publish, with its card', async () => {
    rpc.mockResolvedValue({ data: { status: 'refused', code: 'existing_story', story_id: 's7' }, error: null });
    row({ link_point_id: 'pt' });
    await press();
    expect(screen.getByTestId('clarify-existing-story').textContent).toContain(copy.EXISTING_STORY_TEXT);
    expect(cardOf).toHaveBeenCalledWith('story', 's7', 'user-id-1');
    expect(screen.queryByTestId('clarify-publish-s')).toBeNull();
  });
});

it.each([['ticks', 0], ['ask', 0], ['failed', 0], ['queued', 1]])('an offer in state %s runs %i times', async (state, times) => {
  runOffer({ kind: 'ticks', draftId: 'd', state });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); // a run starts after the call returns
  expect(invoke).toHaveBeenCalledTimes(times);
});

describe('tick list', () => {
  const lines = Array.from({ length: 10 }, (_, i) => ({ id: `l${i}`, text: `line ${i}` }));
  const list = () => draw(<TickList draft={story({ state: 'ticks', tick_lines: lines })} onChanged={() => undefined} />);
  it('nothing is ticked, at most 8 lines, and none ticked sends none and runs nothing', async () => {
    rpc.mockResolvedValue({ data: { status: 'ask', draft_id: 's' }, error: null });
    list();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(8);
    expect(boxes.every((b) => b.getAttribute('aria-checked') === 'false')).toBe(true);
    await act(async () => { fireEvent.click(screen.getByText(copy.NONE_OF_THESE_LABEL)); });
    expect(sent('clarify_tick_lines')).toEqual({ p_draft: 's', p_line_ids: [] });
    expect(invoke).not.toHaveBeenCalled();
  });
  it('the ticked lines are sent in their order and the draft runs', async () => {
    rpc.mockResolvedValue({ data: { status: 'started', draft_id: 's' }, error: null });
    list();
    fireEvent.click(screen.getAllByRole('checkbox')[3]!);
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    await act(async () => { fireEvent.click(screen.getByText(copy.DRAFT_MY_STORY_LABEL)); });
    expect(sent('clarify_tick_lines')).toEqual({ p_draft: 's', p_line_ids: ['l1', 'l3'] });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('two labels are said on the draft', () => {
    draw(<ClarifyStoryCard draft={story({ two_labels: true })} userId="user-id-1" onChanged={() => undefined} />);
    expect(screen.getByTestId('clarify-two-labels')).toBeTruthy();
  });
});

describe('the thread', () => {
  const view = (drafts: ClarifyDraft[], over: object = {}) => draw(
    <ClarifyDraftsView drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1" mentionedId={null} onMention={() => undefined} onReload={() => undefined} first last
      actions={{ onRetry: vi.fn(), onAnother: vi.fn(), onPick: vi.fn(), onChanged: vi.fn() } as never} {...over} />,
  );
  it('a story draft has Publish and no Another point', () => {
    view([story()], { start: { startKind: 'for_point' } });
    expect(screen.getByText(copy.STORY_DRAFT_LINE)).toBeTruthy();
    expect(screen.getByTestId('clarify-publish-s')).toBeTruthy();
    expect(screen.queryByTestId('clarify-another')).toBeNull();
  });
  it('a question is one turn and a failed story has Retry', () => {
    view([story({ state: 'ask', kind: 'point' })]);
    expect(screen.getByText(copy.ASK_TAKEAWAY_ONLY)).toBeTruthy(); // nothing was published in this thread, so no "Published."
    cleanup();
    view([story({ state: 'failed' })]);
    expect(screen.getByText(copy.STORY_FAILED_TEXT)).toBeTruthy();
    expect(screen.getByText(copy.RETRY_LABEL)).toBeTruthy();
  });
  it('a pasted answer of several lines keeps its line breaks, as a chat message does', () => {
    view([story({ cited_lines: [{ id: 'l', text: 'First line\nSecond line' }] })]);
    const line = screen.getByTestId('clarify-cited-s').querySelector('li')!;
    expect(line.textContent).toBe('First line\nSecond line');
    expect(line.className).toContain('whitespace-pre-wrap');
  });
  it('a cut file is said, and the opening question shows in an empty thread', () => {
    view([story({ source: { id: 'f', kind: 'file', cut: true, chars_kept: 100, chars_total: 200 } })]);
    expect(screen.getByText(copy.FILE_CUT_TEXT(100, 200))).toBeTruthy();
    cleanup();
    view([], { question: copy.STORY_QUESTION });
    expect(screen.getByText(copy.STORY_QUESTION)).toBeTruthy();
  });
});

describe('upload', () => {
  const pick = async (file: File) => {
    const { container } = draw(<ClarifyUpload />);
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  };
  it('reads the file, starts its thread, runs it once and opens it; the name is not counted', async () => {
    invoke.mockResolvedValueOnce({ data: { name: 'secret.txt', text: 'hello', truncated: false, total: 5 }, error: null });
    rpc.mockResolvedValue({ data: { status: 'started', draft_id: 'd', thread_root_id: 'r', mirror_conversation_id: 'm' }, error: null });
    await pick(new File(['hello'], 'secret.txt'));
    await waitFor(() => expect(nav).toHaveBeenCalledTimes(1));
    expect(sent('clarify_start_file')).toEqual({ p_name: 'secret.txt', p_text: 'hello', p_truncated: false, p_total: 5 });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(track.mock.calls)).not.toContain('secret');
  });
  it('a refused file starts nothing and says nothing of a canvas', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ code: 'UNREADABLE' })) } });
    await pick(new File(['x'], 'x.txt'));
    await waitFor(() => expect(toastFn.error).toHaveBeenCalled());
    expect(toastFn.error.mock.calls[0]?.[0]).not.toMatch(/canvas/i);
    expect(calls('clarify_start_file')).toHaveLength(0);
  });
});

describe('a story button', () => {
  function Where() { const l = useLocation(); return <p data-testid="at">{`${l.pathname}${l.search}`}</p>; }
  function Press({ start, today }: { start: StoryStart; today: string | (() => void) }) {
    const go = useStartStory();
    return <button onClick={() => go(start, today, 'feed')}>go</button>;
  }
  const press = async (start: StoryStart, today: string | (() => void), keep = false) => {
    render(<MemoryRouter initialEntries={['/feed']}><TodaysStoryPage.Provider value={keep}><Press start={start} today={today} /></TodaysStoryPage.Provider><Where /></MemoryRouter>);
    await act(async () => { fireEvent.click(screen.getByText('go')); });
  };
  const at = () => screen.getByTestId('at').textContent;
  const starts: [StoryStart, string, Record<string, unknown>][] = [
    [{ kind: 'story' }, '/create', { p_kind: 'story' }],
    [{ kind: 'for_point', pointId: 'p' }, '/create?pointId=p', { p_kind: 'for_point', p_point: 'p' }],
    [{ kind: 'for_story', storyId: 's' }, '/story/s?addPoint=true', { p_kind: 'for_story', p_story: 's' }],
    [{ kind: 'for_doc', docId: 'd' }, '/create?docId=d', { p_kind: 'for_doc', p_doc: 'd' }],
  ];
  it.each(starts)('%o opens the Mirror thread and keeps "Write it myself"', async (start, today, args) => {
    seedClarifyAvailability(true);
    rpc.mockResolvedValue({ data: { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' }, error: null });
    await press(start, today);
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(sent('clarify_start_story')).toMatchObject(args);
    expect(writeMyselfHref(start.kind, { pointId: 'p', storyId: 's', docId: 'd' })).toBe(today);
    expect(Object.keys(localStorage).filter((k) => k.startsWith('clarify-self'))).toEqual([]);
  });
  it.each(starts)('%o opens today\'s page when drafting is off, with no start call', async (start, today) => {
    seedClarifyAvailability(false);
    await press(start, today);
    await waitFor(() => expect(at()).toBe(today));
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([{ status: 'unverified' }, { status: 'story_in_doc' }, { status: 'no_mirror' }, { status: 'refused', code: 'not_available' }, {}])('%o opens today\'s page', async (data) => {
    seedClarifyAvailability(true);
    rpc.mockResolvedValue({ data, error: null });
    await press({ kind: 'story' }, '/create');
    await waitFor(() => expect(at()).toBe('/create'));
  });
  it('an existing story opens its Mirror thread', async () => {
    seedClarifyAvailability(true);
    rpc.mockResolvedValue({ data: { status: 'existing_story', story_id: 's7', thread_root_id: 'r', mirror_conversation_id: 'm' }, error: null });
    await press({ kind: 'for_point', pointId: 'p' }, '/create?pointId=p');
    await waitFor(() => expect(at()).toBe('/chats/c/m/t/r'));
    expect(toastFn).not.toHaveBeenCalled();
  });
  it('an existing story with no Mirror is said and opens that story', async () => {
    seedClarifyAvailability(true);
    rpc.mockResolvedValue({ data: { status: 'existing_story', story_id: 's7', thread_root_id: null, mirror_conversation_id: null }, error: null });
    await press({ kind: 'for_point', pointId: 'p' }, '/create?pointId=p');
    await waitFor(() => expect(at()).toBe('/story/s7'));
    expect(toastFn).toHaveBeenCalledWith(copy.EXISTING_STORY_TEXT);
  });
  it('signed out, and inside a chat card: today\'s page with nothing asked', async () => {
    seedClarifyAvailability(true);
    auth.user = null;
    await press({ kind: 'story' }, '/create');
    expect(at()).toBe('/create');
    cleanup();
    auth.user = { id: 'user-id-1' };
    await press({ kind: 'for_point', pointId: 'p' }, '/create?pointId=p', true);
    expect(at()).toBe('/create?pointId=p');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('today\'s form is called in place', async () => {
    seedClarifyAvailability(false);
    const form = vi.fn();
    await press({ kind: 'for_story', storyId: 's' }, form);
    await waitFor(() => expect(form).toHaveBeenCalledTimes(1));
  });
  it('each changed button uses the press, and the unchanged places do not', () => {
    const src = (f: string) => readFileSync(`src/app/${f}`, 'utf8');
    for (const f of ['pages/feed-page.tsx', 'pages/profile-page-v2.tsx', 'pages/doc-detail-page.tsx', 'pages/story-detail-page.tsx', 'pages/PointDetailFooter.tsx', 'components/feed/feed-point-card.tsx',
      'components/feed/feed-story-card.tsx', 'components/social/point-card-with-links.tsx', 'components/social/story-card-with-links.tsx', 'components/social/StoryCardDetail.tsx']) {
      // the press itself, or one of the controls that make it
      expect(src(f), f).toMatch(/startStory(\.fromLink)?\(|<StartStory(Slot|Button|Link)\b|useAddPointPress\(/);
    }
    // and each control makes the press itself
    for (const f of ['pages/chat/StartStoryControls.tsx', 'pages/use-add-point-press.ts']) expect(src(f), f).toMatch(/startStory(\.fromLink)?\(/);
    expect(src('pages/chat/StartStoryControls.tsx').match(/startStory(\.fromLink)?\(/g)).toHaveLength(3);
    for (const f of ['pages/canvas-page.tsx', 'pages/create-story-page.tsx']) expect(src(f), f).not.toContain('useStartStory');
    for (const f of ['AttachmentCard.tsx', 'ChatLinkCard.tsx', 'call/ListeningRoundPointCard.tsx']) expect(src(`pages/chat/${f}`), f).toContain('<TodaysStoryPage.Provider value>');
  });
});
