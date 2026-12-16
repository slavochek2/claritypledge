/** P1632 decision 31: a story started from a chat point card carries the card's message id to the server, and its Publish button says "Publish to chat". */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke: vi.fn() }, auth: { getSession: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { startClarifyStory } from '@/app/data/clarify-story-service';
import { StoryPublishRow } from '@/app/pages/chat/ClarifyStoryTurns';
import * as copy from '@/app/pages/chat/clarify-copy';

const story = (over: Record<string, unknown> = {}) => mapDraft({ id: 's', state: 'done', kind: 'story', story_text: 'My words', story_tags: [], visibility: 'private', is_latest_story: true, ...over })!;

afterEach(() => { cleanup(); rpc.mockReset(); });

describe('the start from a chat card', () => {
  const ok = { status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' };
  it('sends the card\'s message id as p_card', async () => {
    rpc.mockResolvedValueOnce({ data: ok, error: null });
    await startClarifyStory({ kind: 'for_point', pointId: 'p', cardMessageId: 'card-1' });
    expect(rpc).toHaveBeenLastCalledWith('clarify_start_story', { p_kind: 'for_point', p_point: 'p', p_story: null, p_doc: null, p_card: 'card-1' });
  });
  it('CONTROL: a start without a card sends exactly the old arguments', async () => {
    rpc.mockResolvedValueOnce({ data: ok, error: null });
    await startClarifyStory({ kind: 'for_point', pointId: 'p' });
    expect(rpc).toHaveBeenLastCalledWith('clarify_start_story', { p_kind: 'for_point', p_point: 'p', p_story: null, p_doc: null });
  });
});

describe('Publish on a story from a chat card', () => {
  const label = (d: ReturnType<typeof story>) => {
    render(<MemoryRouter><StoryPublishRow draft={d} all={[]} userId="user-id-1" onChanged={() => undefined} /></MemoryRouter>);
    return screen.getByTestId('clarify-publish-s').textContent;
  };
  it('the draft object reads to_chat', () => {
    expect(story({ to_chat: true })).toMatchObject({ toChat: true });
    expect(story({})).toMatchObject({ toChat: false });
  });
  it('reads "Publish to chat" when the thread was started from a card', () => {
    expect(label(story({ to_chat: true }))).toContain(copy.PUBLISH_LABEL);
  });
  it('CONTROL: without a card it reads as before', () => {
    expect(label(story({}))).toContain(copy.PUBLISH_MIRROR_LABEL);
  });
});
