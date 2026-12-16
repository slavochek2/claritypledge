/** P1632: a story thread's composer limits, its links and upload, the chained run, the delete press, the expired file card, and presses that open a new tab. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession } } }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
const STORY = vi.hoisted(() => ({ id: 's7', content: 'My old story words', authorId: 'user-id-1', authorName: 'Ada', authorSlug: 'ada', createdAt: '2026-01-01T08:00:00.000Z', visibility: 'public', tags: [], linkedPointIds: [] }));
const cardOf = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/chat-ui-helpers', async () => ({ ...(await vi.importActual<object>('@/app/data/chat-ui-helpers')), loadAttachment: async (...a: unknown[]) => { cardOf(...a); return { kind: 'story', id: 's7', title: 'x', tags: [], story: STORY, linkedPoints: [] }; } }));
const transcribe = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/transcribe-clip-service', () => ({ transcribeClip: transcribe }));
const voice = vi.hoisted(() => ({ send: null as null | ((wav: Blob) => Promise<void>) }));
vi.mock('@/app/pages/chat/Composer', async () => {
  const real = await vi.importActual<typeof import('@/app/pages/chat/Composer')>('@/app/pages/chat/Composer');
  return { ...real, Composer: (p: Parameters<typeof real.Composer>[0]) => { voice.send = p.onVoiceNote as typeof voice.send; return real.Composer(p); } };
});
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { getClarifyThread } from '@/app/data/clarify-service';
import { LinksInNewTabContext } from '@/app/components/shared/links-in-new-tab';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { ClarifyComposer } from '@/app/pages/chat/ClarifyComposer';
import { ClarifyStoryCard } from '@/app/pages/chat/ClarifyStoryTurns';
import { ForwardedBody } from '@/app/pages/chat/MessageParts';
import { resetClarifyRuns, runClarifyDraft } from '@/app/pages/chat/clarify-run';
import { useClarifyParts } from '@/app/pages/chat/use-clarify-parts';
import { seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useStartStory } from '@/app/pages/chat/use-start-story';
import * as copy from '@/app/pages/chat/clarify-copy';

const ME = 'user-id-1';
const ran = () => invoke.mock.calls.map((c) => (c[1] as { body: { draft_id?: string } }).body.draft_id);
const sent = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
const answer = (name: string, data: unknown) => rpc.mockImplementation(async (n: string) => ({ data: n === name ? data : [], error: null }));
const pause = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  localStorage.clear();
  rpc.mockResolvedValue({ data: [], error: null });
  invoke.mockResolvedValue({ data: { state: 'done' }, error: null });
  getSession.mockResolvedValue({ data: { session: { user: { id: ME } } } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the composer', () => {
  const send = (text: string, props: object = {}) => {
    render(<MemoryRouter><ClarifyComposer rootId="r" userId={ME} working={false} {...props} /></MemoryRouter>);
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: text } });
    fireEvent.submit(field.closest('form')!);
  };
  it.each([['point', 500], ['story', 10000], ['ask_reason', 10000], ['ask_takeaway', 10000], ['story_new', 10000], ['story_first', 10000], ['ticks', 10000], ['point_new', 500]])('mode %s takes %i characters and refuses one more', async (mode, limit) => {
    answer('clarify_message', { status: 'started', draft_id: 'd' });
    send('x'.repeat(limit), { mode, limit });
    await waitFor(() => expect(sent('clarify_message')).toHaveLength(1));
    cleanup();
    localStorage.clear();
    rpc.mockClear();
    send('x'.repeat(limit + 1), { mode, limit });
    await waitFor(() => expect(toastFn.error).toHaveBeenCalledWith(`Keep it under ${limit === 500 ? '500' : '10,000'} characters.`));
    expect(sent('clarify_message')).toHaveLength(0);
  });
  it('with no limit from the server it keeps the 500 of a point', async () => {
    send('x'.repeat(501));
    await waitFor(() => expect(toastFn.error).toHaveBeenCalledWith('Keep it under 500 characters.'));
  });
  it.each([['queued', ['d']], [undefined, ['d']], ['ticks', []], ['ask', []]])('a message answered %s runs %j', async (state, runs) => {
    answer('clarify_message', { status: 'started', draft_id: 'd', kind: 'story', ...(state ? { state } : {}) });
    send('my words');
    await waitFor(() => expect(sent('clarify_message')).toHaveLength(1));
    await pause();
    expect(ran()).toEqual(runs);
  });
});

describe('a story thread', () => {
  const MIRROR = { kind: 'mirror', title: 'Mira', other: null } as unknown as ChatSummary;
  const rootOf = (startKind: string) => ({
    id: 'r', kind: 'clarify', threadRootId: null, isDeleted: false, createdAt: '2026-01-01T08:00:00.000Z', authorId: ME, forwardSnapshot: { scope: 'chat', newPoint: true, startKind },
  }) as unknown as ChatMessage;
  function Thread({ startKind }: { startKind: string }) {
    const root = rootOf(startKind);
    const parts = useClarifyParts(MIRROR, root, ME, [root]);
    return <>{Object.entries(parts.after ?? {}).map(([id, node]) => <div key={id}>{node as ReactNode}</div>)}{parts.footer}</>;
  }
  const open = async (startKind: string, start: object | null, over: object = {}) => {
    answer('get_clarify_thread', { drafts: [], mode: 'story_new', message_limit: 10000, start, ...over });
    render(<MemoryRouter><Thread startKind={startKind} /></MemoryRouter>);
    await waitFor(() => expect(sent('get_clarify_thread').length).toBeGreaterThan(0));
    await pause();
  };
  const FAILED = { drafts: [{ id: 'd', state: 'failed', kind: 'story', created_at: '2026-01-01T08:01:00.000Z' }] };
  it.each([
    ['story', null, '/create'],
    ['for_point', { kind: 'for_point', point_id: 'p' }, '/create?pointId=p'],
    ['for_story', { kind: 'for_story', story_id: 's' }, '/story/s?addPoint=true'],
    ['for_doc', { kind: 'for_doc', doc_id: 'd' }, '/create?docId=d'],
  ])('%s: after a failed draft, "Write it myself" leads to today\'s page from the server\'s answer alone', async (kind, start, href) => {
    await open(kind, start, FAILED);
    const link = screen.getByTestId('clarify-write-myself');
    expect(link.textContent).toBe('Write it myself');
    expect(link.getAttribute('href')).toBe(href);
    fireEvent.click(link);
    expect(track).toHaveBeenCalledWith('clarify_write_myself', { start: kind });
  });
  it.each(['story', 'for_point', 'for_story', 'for_doc'])('%s: the question alone shows no "Write it myself" (decision 27)', async (kind) => {
    await open(kind, { kind, point_id: 'p', story_id: 's', doc_id: 'd' });
    expect(screen.queryByTestId('clarify-write-myself')).toBeNull();
  });
  it.each(['for_point', 'for_story', 'for_doc'])('%s with no id from the server: no link, never a wrong one', async (kind) => {
    await open(kind, null, FAILED);
    expect(screen.queryByTestId('clarify-write-myself')).toBeNull();
  });
  const EXISTING = { kind: 'for_point', point_id: 'p', existing_story_id: 's7' };
  it('an existing story: the Mirror says so and draws its card, with no question, hint, Another point or "Write it myself"', async () => {
    await open('for_point', EXISTING, { mode: 'existing_story' });
    expect(screen.getByText(copy.EXISTING_STORY_TEXT)).toBeTruthy();
    expect(screen.getByTestId('attachment-story').textContent).toContain('My old story words');
    expect(cardOf).toHaveBeenCalledWith('story', 's7', ME);
    expect(screen.queryByText(copy.STORY_QUESTION)).toBeNull();
    expect(screen.queryByTestId('clarify-no-draft-hint')).toBeNull();
    expect(screen.queryByTestId('clarify-another')).toBeNull();
    expect(screen.queryByTestId('clarify-write-myself')).toBeNull();
  });
  it('the story was deleted since: the thread asks its question again', async () => {
    await open('for_point', { ...EXISTING, existing_story_id: null });
    expect(screen.getByText(copy.STORY_QUESTION)).toBeTruthy();
    expect(screen.queryByTestId('clarify-existing-story')).toBeNull();
  });
  it('an unpublished draft in the thread: the story is not drawn above it', async () => {
    await open('for_point', EXISTING, { mode: 'story', drafts: [{ id: 'd', state: 'done', kind: 'story', story_text: 'New', created_at: '2026-01-01T08:01:00.000Z' }] });
    expect(screen.queryByTestId('clarify-existing-story')).toBeNull();
  });
  it('a typed message refused with existing_story says so, keeps the words, draws the card and runs nothing', async () => {
    let refused = false;
    rpc.mockImplementation(async (n: string) => {
      if (n === 'clarify_message') { refused = true; return { data: { status: 'refused', code: 'existing_story', story_id: 's7' }, error: null }; }
      return { data: n === 'get_clarify_thread' ? { drafts: [], message_limit: 10000, mode: refused ? 'existing_story' : 'story_new', start: refused ? EXISTING : { ...EXISTING, existing_story_id: null } } : [], error: null };
    });
    render(<MemoryRouter><Thread startKind="for_point" /></MemoryRouter>);
    await screen.findByText(copy.STORY_QUESTION);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'my long answer' } });
    fireEvent.submit(field.closest('form')!);
    expect(await screen.findByText('My old story words')).toBeTruthy();
    expect(screen.getByText(copy.EXISTING_STORY_TEXT)).toBeTruthy(); // the thread says it once
    expect(toastFn).not.toHaveBeenCalled();
    expect(toastFn.error).not.toHaveBeenCalled();
    expect(field.value ?? field.textContent).toContain('my long answer');
    expect(ran()).toEqual([]);
  });
  it('a voice message there is not transcribed and keeps its recording', async () => {
    await open('for_point', EXISTING, { mode: 'existing_story' });
    await act(async () => { await expect(voice.send!(new Blob(['x']))).rejects.toThrow(); });
    expect(screen.getByText(copy.EXISTING_STORY_TEXT)).toBeTruthy(); // the thread says it once
    expect(toastFn).not.toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });
  it('the server\'s start kind is enough: the root message names none', async () => {
    await open('', { kind: 'for_doc', doc_id: 'd' }, FAILED);
    expect(screen.getByTestId('clarify-write-myself').getAttribute('href')).toBe('/create?docId=d');
  });
  it('an old answer carries no start', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await getClarifyThread('r')).start).toBeUndefined();
  });
  // founder 2026-12-08: the link is part of the failure message, beside Retry, and drawn once (not again under the box)
  it('a failed draft: "Write it myself" sits in its failure line beside Retry, once', async () => {
    await open('story', null, FAILED);
    const line = screen.getByTestId('clarify-failed-d');
    expect(within(line).getByTestId('clarify-retry')).toBeTruthy();
    expect(within(line).getByTestId('clarify-write-myself').getAttribute('href')).toBe('/create');
    expect(screen.getAllByTestId('clarify-write-myself')).toHaveLength(1);
  });
  it('only the latest card\'s failure line carries it: an earlier failure followed by a new one shows one link, on the newest', async () => {
    await open('story', null, { drafts: [
      { id: 'd1', state: 'failed', kind: 'story', created_at: '2026-01-01T08:01:00.000Z' },
      { id: 'd2', state: 'failed', kind: 'story', created_at: '2026-01-01T08:02:00.000Z' },
    ] });
    expect(within(screen.getByTestId('clarify-failed-d1')).queryByTestId('clarify-write-myself')).toBeNull();
    expect(within(screen.getByTestId('clarify-failed-d2')).getByTestId('clarify-write-myself')).toBeTruthy();
    expect(screen.getAllByTestId('clarify-write-myself')).toHaveLength(1);
  });
  it('the daily limit: the link sits in the limit line (no Retry there), once', async () => {
    await open('story', null, { drafts: [{ id: 'd', state: 'capped', kind: 'story', created_at: '2026-01-01T08:01:00.000Z' }] });
    const line = screen.getByTestId('clarify-failed-d');
    expect(within(line).getByTestId('clarify-write-myself').getAttribute('href')).toBe('/create');
    expect(within(line).queryByTestId('clarify-retry')).toBeNull();
    expect(screen.getAllByTestId('clarify-write-myself')).toHaveLength(1);
  });
  it('a finished draft offers no "Write it myself" (decision 27: the Mirror is helping)', async () => {
    await open('story', null, { drafts: [{ id: 'd', state: 'done', kind: 'story', story_text: 'New', created_at: '2026-01-01T08:01:00.000Z' }] });
    expect(screen.queryByTestId('clarify-write-myself')).toBeNull();
  });
  it('the daily limit keeps the link', async () => {
    await open('story', null, { drafts: [{ id: 'd', state: 'capped', kind: 'story', created_at: '2026-01-01T08:01:00.000Z' }] });
    expect(screen.getByText(copy.CAPPED_TEXT)).toBeTruthy();
    expect(screen.getByTestId('clarify-write-myself')).toBeTruthy();
  });
  it('the upload is offered in a story thread only, and a file picked there is read', async () => {
    await open('for_point', null);
    expect(screen.queryByTestId('canvas-upload')).toBeNull();
    cleanup();
    await open('story', null);
    expect(screen.getByTestId('canvas-upload')).toBeTruthy();
    invoke.mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ code: 'UNREADABLE' })) } });
    await act(async () => { fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'x.txt')] } }); });
    await waitFor(() => expect(toastFn.error).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});

describe('a chained story', () => {
  it.each([['queued', ['d1', 'd2']], ['ticks', ['d1']], ['ask', ['d1']], ['done', ['d1']]])('next_state %s runs %j', async (next_state, runs) => {
    invoke.mockResolvedValueOnce({ data: { state: 'done', next_draft_id: 'd2', next_state }, error: null });
    await runClarifyDraft('d1');
    await pause();
    expect(ran()).toEqual(runs);
  });
});

describe('deleting a story draft', () => {
  const press = async (data: unknown) => {
    answer('clarify_draft_delete', data);
    const changed = vi.fn();
    const draft = mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words', visibility: 'private', is_latest_story: true })!;
    render(<MemoryRouter><ClarifyStoryCard draft={draft} userId={ME} onChanged={changed} /></MemoryRouter>);
    fireEvent.click(screen.getByLabelText('Delete story'));
    expect(sent('clarify_draft_delete')).toHaveLength(0);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })); });
    await pause();
    return changed;
  };
  it('asks first, then deletes and starts the half that was offered', async () => {
    const changed = await press({ status: 'deleted', offer: { kind: 'point', draft_id: 'd9', state: 'queued' } });
    expect(sent('clarify_draft_delete')).toEqual([{ p_draft: 's' }]);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(ran()).toEqual(['d9']);
    expect(track).toHaveBeenCalledWith('clarify_draft_deleted', expect.objectContaining({ half: 'story' }));
  });
  it('a refusal says so and changes nothing', async () => {
    const changed = await press({ status: 'refused', code: 'busy' });
    expect(toastFn.error).toHaveBeenCalledWith(copy.DELETE_FAILED_TEXT);
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('the file card', () => {
  it.each([[{ fileName: 'notes.txt' }, 'notes.txt'], [{ fileExpired: true }, 'File expired'], [{ fileName: 'notes.txt', fileExpired: true }, 'File expired']])('%j shows %s', (file, text) => {
    const msg = {
      id: 'm', conversationId: 'c', authorId: ME, body: null, createdAt: '2026-01-01T10:00:00Z', isDeleted: false, threadRootId: null, forwardedFromMessageId: null, kind: 'clarify', attachmentKind: null,
      forwardSnapshot: { scope: 'chat', body: null, authorName: null, createdAt: '2026-01-01T10:00:00Z', conversationKind: 'mirror', conversationTitle: null, thread: [], ...file },
    } as unknown as ChatMessage;
    render(<MemoryRouter><ChatContext.Provider value={{ chats: [] } as unknown as ChatContextValue}><ForwardedBody msg={msg} viewerId={ME} /></ChatContext.Provider></MemoryRouter>);
    expect(screen.getByTestId('clarify-file-card').textContent).toBe(text);
  });
});

describe('a press that opens a new tab', () => {
  function Press({ today }: { today: string | (() => void) }) {
    const go = useStartStory();
    return <button onClick={() => go({ kind: 'for_point', pointId: 'p' }, today, 'feed')}>go</button>;
  }
  const press = (today: string | (() => void), how: 'context' | 'embed') => {
    const tab = { opener: {} as unknown, location: { href: '' }, close: vi.fn() };
    const opened = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    render(
      <MemoryRouter initialEntries={[how === 'embed' ? '/x?embed=true' : '/x']}>
        <LinksInNewTabContext.Provider value={how === 'context'}><Press today={today} /></LinksInNewTabContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('go'));
    expect(opened, 'opened inside the press itself').toHaveBeenCalledWith('about:blank', '_blank');
    return tab;
  };
  it.each(['context', 'embed'] as const)('%s: the thread opens in that tab, which cannot reach this page', async (how) => {
    seedClarifyAvailability(true);
    answer('clarify_start_story', { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' });
    const tab = press('/create?pointId=p', how);
    await waitFor(() => expect(tab.location.href).toBe(`${window.location.origin}/chats/c/m/t/r`));
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });
  it.each(['context', 'embed'] as const)('%s: drafting off opens today\'s page in that tab', async (how) => {
    seedClarifyAvailability(false);
    const tab = press('/create?pointId=p', how);
    await waitFor(() => expect(tab.location.href).toBe(`${window.location.origin}/create?pointId=p`));
  });
  // round 12 review: a tab opened for the press and closed again when the answer was "not now" flashed; with the form on this page no tab opens at all
  it.each(['context', 'embed'] as const)('%s: today\'s form is on this page: no tab opens, the form opens here', async (how) => {
    seedClarifyAvailability(true);
    answer('clarify_start_story', { status: 'unverified' });
    const opened = vi.spyOn(window, 'open');
    const form = vi.fn();
    render(
      <MemoryRouter initialEntries={[how === 'embed' ? '/x?embed=true' : '/x']}>
        <LinksInNewTabContext.Provider value={how === 'context'}><Press today={form} /></LinksInNewTabContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByText('go'));
    await waitFor(() => expect(form).toHaveBeenCalledTimes(1));
    expect(opened).not.toHaveBeenCalled();
  });
});
