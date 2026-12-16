/** P1632: the drafts as the server sends them, and what the Mirror says above each. */
import { describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke } } }));

import { mapDraft } from '@/app/data/clarify-draft-map';
import { mapForwardSnapshot } from '@/app/data/chat-snapshot';
import { deleteClarifyDraft, getClarifyThread, invokeClarifyDraft, type ClarifyDraft } from '@/app/data/clarify-service';
import * as story from '@/app/data/clarify-story-service';
import { endLine, mirrorLine, openingQuestion, refusedLine } from '@/app/pages/chat/clarify-story-lines';
import * as copy from '@/app/pages/chat/clarify-copy';

const row = (over: Record<string, unknown>): ClarifyDraft => mapDraft({ id: 'd1', state: 'done', kind: 'point', ...over })!;
const aPoint = (over: Record<string, unknown> = {}) => row({ id: 'p', point: { id: 'pt', statement: 'S', owner_position: null }, ...over });
const aStory = (over: Record<string, unknown> = {}) => row({ id: 's', kind: 'story', story_text: 'T', is_latest_story: true, ...over });
const said = (d: ClarifyDraft, all: ClarifyDraft[] = [d], start = {}) => mirrorLine(d, all, start);
const published = { ever_published: true };

describe('the saved drafts', () => {
  it('a story row carries its fields; a row with no kind stays a plain point draft', () => {
    expect(aStory({ cited_lines: [{ id: 'l', text: 'x' }], partner_gone: true })).toMatchObject({ kind: 'story', storyText: 'T', partnerGone: true, isLatest: true, cited: [{ id: 'l', text: 'x' }] });
    expect(aStory({ is_latest_story: false }).isLatest).toBe(false);
    expect(mapDraft({ id: 'd', state: 'done' })).not.toHaveProperty('storyText');
  });
  it('the thread says its mode and limit, and the drafts stay a list', async () => {
    rpc.mockResolvedValueOnce({ data: { drafts: [{ id: 'd', state: 'ask', kind: 'story' }], mode: 'ask_reason', message_limit: 10000 }, error: null });
    const t = await getClarifyThread('r');
    expect([t.length, t.mode, t.messageLimit]).toEqual([1, 'ask_reason', 10000]);
  });
  it('a file root keeps its name, then says it expired', () => {
    const snap = (o: object) => mapForwardSnapshot({ scope: 'chat', new_point: true, conversation_kind: 'mirror', ...o } as never);
    expect(snap({ file_name: 'a.pdf' })).toMatchObject({ fileName: 'a.pdf' });
    expect(snap({ file_expired: true })).toMatchObject({ fileExpired: true });
    expect(snap({ start_kind: 'for_point' })).toMatchObject({ startKind: 'for_point' });
    expect(snap({})).not.toHaveProperty('startKind');
  });
});

describe('the calls', () => {
  it('each start answer is a value', async () => {
    const answer = async (data: unknown) => { rpc.mockResolvedValueOnce({ data, error: null }); return story.startClarifyStory({ kind: 'for_point', pointId: 'p' }); };
    expect(await answer({ status: 'started', thread_root_id: 'r', mirror_conversation_id: 'm' })).toEqual({ status: 'started', threadRootId: 'r', mirrorConversationId: 'm' });
    expect(rpc).toHaveBeenLastCalledWith('clarify_start_story', { p_kind: 'for_point', p_point: 'p', p_story: null, p_doc: null });
    expect(await answer({ status: 'existing_story', story_id: 's', thread_root_id: 'r', mirror_conversation_id: 'm' })).toEqual({ status: 'existing_story', storyId: 's', threadRootId: 'r', mirrorConversationId: 'm' });
    expect(await answer({ status: 'existing_story', story_id: 's', thread_root_id: null, mirror_conversation_id: null })).toEqual({ status: 'existing_story', storyId: 's', threadRootId: null, mirrorConversationId: null });
    expect(await answer({ status: 'refused', code: 'chat_bound' })).toEqual({ status: 'refused', code: 'chat_bound' });
    expect(await answer({ status: 'unverified' })).toEqual({ status: 'unverified' });
    await expect(answer({})).rejects.toThrow();
  });
  it('a file refusal is its code; a delete carries the offer; a run carries the chained story', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ code: 'UNSUPPORTED' }), { status: 415 }) } });
    expect(await story.readClarifyFile(new File(['x'], 'x.txt'))).toEqual({ ok: false, code: 'UNSUPPORTED' });
    rpc.mockResolvedValueOnce({ data: { status: 'ok', offer: { kind: 'story', draft_id: 'd2', state: 'queued' } }, error: null });
    expect(await deleteClarifyDraft('d')).toEqual({ status: 'ok', offer: { kind: 'story', draftId: 'd2', state: 'queued' } });
    invoke.mockResolvedValueOnce({ data: { state: 'done', draft_id: 'd', next_draft_id: 'n', next_state: 'ticks', found_point: true, found_story: false }, error: null });
    expect(await invokeClarifyDraft('d')).toEqual({ ok: true, next: { draftId: 'n', state: 'ticks' }, found: { point: true, story: false } });
  });
});

describe('what the Mirror says', () => {
  it.each([['ready', copy.FOUND_BOTH('point')], ['tick', copy.FOUND_BOTH('point')], ['ask', copy.FOUND_POINT], ['none', null]])('a first point with plan %s', (story_plan, line) => {
    expect(said(aPoint({ story_plan }))).toBe(line);
  });
  it('a point picked from several does not say "I found 1 point" (founder 2026-12-08); control: the same point unpicked does', () => {
    for (const chosen of [{ topic_pick: true }, { press_chosen: true }]) {
      const ask = aPoint({ story_plan: 'ask', ...chosen });
      const ready = aPoint({ story_plan: 'ready', ...chosen });
      expect(said(ask, [ask])).toBe(copy.NO_REASON_TEXT);
      expect(said(ready, [ready])).toBeNull();
    }
    const ask = aPoint({ story_plan: 'ask' });
    const ready = aPoint({ story_plan: 'ready' });
    expect(said(ask, [ask])).toBe(copy.FOUND_POINT);
    expect(said(ready, [ready])).toBe(copy.FOUND_BOTH('point'));
  });
  it('the drafts read carries the choice: press_chosen (d34 r2) and topic_pick (d34 r3); control: absent reads false', () => {
    expect(aPoint({ press_chosen: true }).pressChosen).toBe(true);
    expect(aPoint({ topic_pick: true }).topicPick).toBe(true);
    expect(aPoint().pressChosen).toBe(false);
    expect(aPoint().topicPick).toBe(false);
  });
  it('a New point thread and an old answer say nothing', () => {
    expect(mirrorLine(aPoint({ story_plan: 'ask' }), [aPoint()], { newPoint: true })).toBeNull();
    expect(said(mapDraft({ id: 'd', state: 'done' })!)).toBeNull();
  });
  it('a refusal that found a story gives way to it', () => {
    expect(refusedLine(aPoint({ state: 'refused', story_plan: 'ready' }))).toBe(copy.FOUND_STORY);
    expect(refusedLine(aPoint({ state: 'refused', story_plan: 'tick' }))).toBeNull();
    expect(refusedLine(aPoint({ state: 'refused', story_plan: 'none' }))).toBeUndefined();
  });
  it('the second half after a Publish', () => {
    const p = aPoint(published);
    const s = aStory({ link_point_id: 'pt' });
    expect(said(s, [p, s])).toBe(copy.STORY_AFTER_POINT);
    const s1 = aStory({ story_published: true, published_story_id: 'st' });
    const p2 = aPoint({ link_story_id: 'st', offer_kind: 'point' });
    expect(said(p2, [s1, p2])).toBe(copy.POINT_AFTER_STORY);
    expect(endLine([s1, aPoint({ link_story_id: 'st', ...published })])).toBe(copy.ALL_PUBLISHED);
    expect(endLine([s1, p2])).toBeNull();
  });
  it('the half that is left after a delete', () => {
    expect(said(aPoint({ offer_kind: 'point' }))).toBe(copy.REMOVED_OFFER('point'));
    expect(said(aStory())).toBe(copy.REMOVED_OFFER('story'));
  });
  it('the questions', () => {
    const p = aPoint(published);
    const ask = aStory({ id: 'a', state: 'ask', link_point_id: 'pt' });
    expect(said(ask, [p, ask])).toBe(copy.ASK_REASON);
    const none = aStory({ state: 'ask', link_point_id: 'pt', source: { id: 'f', kind: 'file' } });
    expect(said(none, [p, none])).toBe(copy.ASK_AFTER_NO_TICKS);
    // "Published." only when this thread just published the story the point is for
    const s = aStory({ published_story_id: 'st', story_published: true });
    const take = aPoint({ id: 'q', state: 'ask', link_story_id: 'st' });
    expect(said(take, [s, take])).toBe(copy.ASK_TAKEAWAY);
  });
  // founder live test: "+ Add a point" on an old published story opened with "Published." though nothing was just published
  it.each([
    ['a plain question', {}],
    ['a fixed partner story from outside the thread', { link_story_id: 'old-story' }],
    ['a guess run at the start of a "+ Add a point" thread', { link_story_id: 'old-story', run_kind: 'guess', guess_place: 'B', state: 'failed' }],
  ])('%s: the takeaway question does not say "Published."', (_, over) => {
    const d = aPoint({ state: 'ask', ...over });
    const line = said(d, [d], { startKind: 'for_story' });
    expect(line).toBe(copy.ASK_TAKEAWAY_ONLY);
    expect(line).not.toContain('Published');
  });
  it('"+ Add a story" on a point from outside the thread: the questions do not say "Published."', () => {
    for (const d of [aStory({ state: 'ask', link_point_id: 'old-point' }), aStory({ state: 'ticks', link_point_id: 'old-point' }), aStory({ link_point_id: 'old-point' })]) {
      expect(said(d, [d], { startKind: 'for_point' }) ?? '').not.toContain('Published');
    }
  });
  it('the tick list says why it is there', () => {
    const p = aPoint(published);
    const t = aStory({ state: 'ticks', link_point_id: 'pt' });
    expect(said(t, [p, t])).toBe(`${copy.TICK_LEAD_PUBLISHED} ${copy.TICK_QUESTION}`);
    const r = aPoint({ state: 'refused', story_plan: 'tick' });
    const t2 = aStory({ state: 'ticks' });
    expect(said(t2, [r, t2])).toBe(`${copy.TICK_LEAD_FOUND} ${copy.TICK_QUESTION}`);
  });
  it('each start opens with its own question', () => {
    expect(['story', 'for_doc', 'for_point', 'for_story', undefined].map((startKind) => openingQuestion({ startKind: startKind as never })))
      .toEqual([copy.STORY_START_TEXT, copy.DOC_STORY_START_TEXT, copy.STORY_QUESTION, null, null]);
  });
});
