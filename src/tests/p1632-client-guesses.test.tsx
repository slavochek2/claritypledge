/** P1632 decision 26: guesses beside the typing box, the pick, and how a guess row reads (fix15 contract). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession } } }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'user-id-1', name: 'Ada' }, session: null, sessionChecked: true }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { startClarifyStory } from '@/app/data/clarify-story-service';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { useClarifyParts } from '@/app/pages/chat/use-clarify-parts';
import * as copy from '@/app/pages/chat/clarify-copy';
import { analytics } from '@/lib/mixpanel';

const ME = 'user-id-1';
const sent = (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
const ran = () => invoke.mock.calls.map((c) => (c[1] as { body: { draft_id?: string } }).body.draft_id);
const pause = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const GUESSES = ['I saw it fail twice.', 'My first shop closed.', 'A friend told me.'];
const row = (over: object = {}) => ({ id: 'g', kind: 'story', state: 'guesses', run_kind: 'guess', guess_for: 'story', guess_place: 'B', guesses: GUESSES, guess_picked: null, created_at: '2026-01-01T08:01:00.000Z', ...over });

beforeEach(() => {
  vi.clearAllMocks();
  resetClarifyRuns();
  localStorage.clear();
  rpc.mockResolvedValue({ data: [], error: null });
  invoke.mockResolvedValue({ data: { state: 'done' }, error: null });
  getSession.mockResolvedValue({ data: { session: { user: { id: ME } } } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('reading a guess row', () => {
  it('a guesses row keeps up to 3 guesses', () => {
    const d = mapDraft(row({ guesses: [...GUESSES, 'a fourth'] }))!;
    expect(d.state).toBe('guesses');
    expect(d.guesses).toEqual(GUESSES);
    expect(d.runKind).toBe('guess');
  });
  it.each(['failed', 'capped'])('a guess run that %s reads as the question it replaced', (state) => {
    expect(mapDraft(row({ state, guesses: null }))!.state).toBe('ask');
  });
  it('an ordinary failed run is still failed', () => {
    expect(mapDraft(row({ state: 'failed', run_kind: null }))!.state).toBe('failed');
  });
  it('a start that queued a guess run runs it once', async () => {
    rpc.mockResolvedValue({ data: { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm', draft_id: 'g', state: 'queued', kind: 'story' }, error: null });
    expect(await startClarifyStory({ kind: 'for_point', pointId: 'p' })).toMatchObject({ run: { draftId: 'g', state: 'queued' } });
  });
});

describe('guesses beside the box', () => {
  const MIRROR = { kind: 'mirror', title: 'Mira', other: null } as unknown as ChatSummary;
  const root = { id: 'r', kind: 'clarify', threadRootId: null, isDeleted: false, createdAt: '2026-01-01T08:00:00.000Z', authorId: ME, forwardSnapshot: { scope: 'chat', newPoint: true, startKind: 'for_point' } } as unknown as ChatMessage;
  function Thread() {
    const parts = useClarifyParts(MIRROR, root, ME, [root]);
    return <>{Object.entries(parts.after ?? {}).map(([id, node]) => <div key={id}>{node as ReactNode}</div>)}{parts.footer}</>;
  }
  const open = async (draft: object | null, pick: object = { status: 'started', draft_id: 'n', kind: 'story', state: 'queued' }, thread: object = {}) => {
    rpc.mockImplementation(async (n: string) => ({
      data: n === 'get_clarify_thread' ? { drafts: draft ? [draft] : [], mode: 'story_new', message_limit: 10000, start: { kind: 'for_point', point_id: 'p' }, ...thread }
        : n === 'clarify_guess_pick' ? pick : n === 'clarify_message' ? { status: 'started', draft_id: 'm2', kind: 'story', state: 'queued' } : [],
      error: null,
    }));
    render(<MemoryRouter><Thread /></MemoryRouter>);
    await waitFor(() => expect(sent('get_clarify_thread').length).toBeGreaterThan(0));
    await pause();
  };
  const field = () => screen.getByRole('textbox') as HTMLTextAreaElement;
  const submit = () => fireEvent.submit(field().closest('form')!);

  it('shows each guess as a blue-bordered button of at least 44px, under the thread\'s question', async () => {
    await open(row());
    expect(screen.getByText(copy.STORY_QUESTION)).toBeTruthy();
    const buttons = screen.getAllByTestId('clarify-guess');
    expect(buttons.map((b) => b.textContent)).toEqual(GUESSES);
    for (const b of buttons) {
      expect(b.className).toContain('min-h-11');
      expect(b.className).toContain('whitespace-normal'); // long words wrap at 320px
      expect(b.className).toContain('border-blue-600');
    }
  });
  // decision 29: a tap TAKES the guess: it is sent as the owner's answer at once and the box stays empty
  it.each(['A', 'B', 'C', 'D', 'E'])('place %s: a tap sends the guess as it is, the draft runs at once, and the box stays empty', async (place) => {
    await open(row({ guess_place: place }));
    fireEvent.click(screen.getAllByTestId('clarify-guess')[1]);
    await waitFor(() => expect(sent('clarify_guess_pick')).toEqual([{ p_draft: 'g', p_index: 1, p_text: null }]));
    await pause();
    expect(ran()).toEqual(['n']);
    expect(field().value).toBe('');
    expect(sent('clarify_message')).toEqual([]);
  });
  it('the tapped guess shows it is starting while the pick is out, and a second tap sends nothing more', async () => {
    let answer: (v: unknown) => void = () => undefined;
    await open(row());
    rpc.mockImplementation((n: string) => (n === 'clarify_guess_pick' ? new Promise((r) => { answer = r; }) : Promise.resolve({ data: [], error: null })));
    const tapped = screen.getAllByTestId('clarify-guess')[0];
    fireEvent.click(tapped);
    await waitFor(() => expect(tapped.getAttribute('aria-busy')).toBe('true'));
    expect(tapped.textContent).toContain(copy.TOPIC_STARTING_TEXT);
    fireEvent.click(screen.getAllByTestId('clarify-guess')[2]);
    expect(sent('clarify_guess_pick')).toHaveLength(1);
    await act(async () => { answer({ data: { status: 'started', draft_id: 'n', kind: 'story', state: 'queued' }, error: null }); });
  });
  it('no code path copies a guess into the box', async () => {
    await open(row());
    fireEvent.click(screen.getAllByTestId('clarify-guess')[0]);
    await pause();
    expect(field().value).toBe('');
  });
  it('words typed without a tap are an ordinary answer', async () => {
    await open(row());
    fireEvent.change(field(), { target: { value: 'my own answer' } });
    submit();
    await waitFor(() => expect(sent('clarify_message')).toHaveLength(1));
    expect(sent('clarify_guess_pick')).toEqual([]);
  });
  it('a pick the server refuses (the guesses changed) rereads the thread, sends no message and leaves the box empty', async () => {
    await open(row(), { status: 'refused', code: 'not_guesses' });
    const reads = sent('get_clarify_thread').length;
    fireEvent.click(screen.getAllByTestId('clarify-guess')[2]);
    await waitFor(() => expect(sent('get_clarify_thread').length).toBeGreaterThan(reads));
    expect(sent('clarify_message')).toEqual([]);
    expect(field().value).toBe('');
  });
  it('a busy answer says so', async () => {
    await open(row(), { status: 'busy' });
    fireEvent.click(screen.getAllByTestId('clarify-guess')[0]);
    await waitFor(() => expect(toastFn).toHaveBeenCalledWith(copy.CLARIFY_BUSY_TOAST));
  });
  it.each(['capped', 'failed'])('a %s guess run shows the question and "Write it myself" (decision 27)', async (state) => {
    await open(row({ state, guesses: null }));
    expect(screen.getByText(copy.STORY_QUESTION)).toBeTruthy();
    expect(screen.getByTestId('clarify-write-myself').getAttribute('href')).toBe('/create?pointId=p');
  });
  // a guess run stopped at the limit while still asking has no failure line: the link stays under the box, once (founder 2026-12-08 moved it only where a failure line exists)
  it('a guess run stopped at the limit while asking keeps the link under the box, once', async () => {
    await open(row({ state: 'ask', error_code: 'capped', guesses: null }));
    expect(screen.queryByTestId('clarify-failed-g')).toBeNull();
    expect(screen.getAllByTestId('clarify-write-myself')).toHaveLength(1);
    expect(screen.getByTestId('clarify-write-myself').getAttribute('href')).toBe('/create?pointId=p');
  });
  it('a guess run ended by the owner\'s own answer offers no link', async () => {
    await open(row({ state: 'failed', error_code: 'answered', guesses: null }));
    expect(screen.queryByTestId('clarify-write-myself')).toBeNull();
  });
  it('a failed guess run shows the question and no guesses', async () => {
    await open(row({ state: 'failed', guesses: null }));
    expect(screen.getByText(copy.STORY_QUESTION)).toBeTruthy();
    expect(screen.queryByTestId('clarify-guesses')).toBeNull();
  });
  it('a guess run still working shows the Mirror thinking and no guesses', async () => {
    await open(row({ state: 'running', guesses: null }));
    expect(screen.getByTestId('clarify-thinking')).toBeTruthy();
    expect(screen.queryByTestId('clarify-guesses')).toBeNull();
  });
  // founder testing: the question showed and the guesses popped in seconds later with no sign the Mirror was working
  it.each(['queued', 'running'])('a question whose guess run is %s shows the question and, under it, the Mirror thinking', async (guessState) => {
    await open(row({ state: 'ask', guess_state: guessState, guesses: null, guess_place: 'B' }));
    const thinking = screen.getByTestId('clarify-thinking');
    const question = screen.getByText(copy.STORY_QUESTION);
    expect(question.compareDocumentPosition(thinking) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('clarify-guesses')).toBeNull();
  });
  it('CONTROL: a plain question (no guess run) shows no thinking', async () => {
    await open(row({ state: 'ask', run_kind: null, guesses: null, guess_place: null }));
    expect(screen.queryByTestId('clarify-thinking')).toBeNull();
  });
  it('once the guesses arrive the thinking goes', async () => {
    await open(row());
    expect(screen.queryByTestId('clarify-thinking')).toBeNull();
    expect(screen.getAllByTestId('clarify-guess').length).toBeGreaterThan(0);
  });
  // round 11 review: the question with guesses is a question shown, and a tapped guess is an answer
  const events = (name: string) => vi.mocked(analytics.track).mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
  it('a question with guesses counts as a question shown, once, even after it was shown while the guesses loaded', async () => {
    await open(row({ state: 'ask', guess_state: 'running', guesses: null }));
    expect(events('clarify_question_shown')).toEqual([{ question: 'reason' }]);
    cleanup();
    await open(row());
    expect(events('clarify_question_shown')).toEqual([{ question: 'reason' }]);
  });
  it('a guesses row on its own counts as a question shown', async () => {
    await open(row());
    expect(events('clarify_question_shown')).toEqual([{ question: 'reason' }]);
  });
  it('a tapped guess counts as the question answered, as a typed answer does, marked as a guess', async () => {
    await open(row());
    fireEvent.click(screen.getAllByTestId('clarify-guess')[0]);
    await waitFor(() => expect(events('clarify_question_answered')).toEqual([{ question: 'story_new', guess: true }]));
  });
  it('CONTROL: a typed answer counts as answered with no guess marker', async () => {
    await open(row());
    fireEvent.change(field(), { target: { value: 'my own answer' } });
    submit();
    await waitFor(() => expect(events('clarify_question_answered')).toEqual([{ question: 'story_new' }]));
  });
  // round 12 review: place D ("+ Add a point" on a story) asks too, and Share a Story's opening question is a question shown
  const D = { mode: 'point_new', message_limit: 500, start: { kind: 'for_story', story_id: 's' } };
  it('place D: a tapped guess counts as the question answered, marked as a guess', async () => {
    await open(row({ kind: 'point', guess_for: 'point', guess_place: 'D' }), { status: 'started', draft_id: 'n', kind: 'point', state: 'queued' }, D);
    fireEvent.click(screen.getAllByTestId('clarify-guess')[0]);
    await waitFor(() => expect(events('clarify_question_answered')).toEqual([{ question: 'point_new', guess: true }]));
  });
  it('place D: a typed answer counts as the question answered', async () => {
    await open(row({ kind: 'point', guess_for: 'point', guess_place: 'D' }), undefined, D);
    fireEvent.change(field(), { target: { value: 'my point' } });
    submit();
    await waitFor(() => expect(events('clarify_question_answered')).toEqual([{ question: 'point_new' }]));
  });
  it('Share a Story: the opening question (no draft row yet) counts as a question shown, once', async () => {
    await open(null, undefined, { mode: 'story_first', start: { kind: 'story' } });
    expect(screen.getByText(copy.STORY_START_TEXT)).toBeTruthy();
    expect(events('clarify_question_shown')).toEqual([{ question: 'reason' }]);
    cleanup();
    await open(null, undefined, { mode: 'story_first', start: { kind: 'story' } });
    expect(events('clarify_question_shown')).toEqual([{ question: 'reason' }]);
  });
  it('CONTROL: a thread that already has a drafted story shows no opening question and counts none', async () => {
    await open(row({ state: 'done', run_kind: null, guesses: null, story_text: 'My story words' }), undefined, { mode: 'story', start: { kind: 'story' } });
    expect(screen.queryByText(copy.STORY_START_TEXT)).toBeNull();
    expect(events('clarify_question_shown')).toEqual([]);
  });
  it('while guesses load the box stays usable: typed words are sent and end the guess run', async () => {
    await open(row({ state: 'running', guesses: null }));
    fireEvent.change(field(), { target: { value: 'my own answer' } });
    submit();
    await waitFor(() => expect(sent('clarify_message')).toHaveLength(1));
  });
});
