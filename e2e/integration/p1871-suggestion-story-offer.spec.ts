/**
 * @file p1871-suggestion-story-offer.spec.ts
 * @description P1871 (migration 20261217094709): a point drafted from a tapped Mirror suggestion (clarify_another with an instruction, after a press the
 * Mirror refused) is offered its story like a direct press (story_plan 'ask'); "Another point" after a drafted point is unchanged (story_plan 'none').
 * Calls the real RPC as a signed-in, verified owner; the refused and done states the edge function would write are set with the admin client.
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin as admin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { signIn, ok, mirrorOf, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

type Res = { status: string; draft_id: string; thread_root_id: string };

test.describe('P1871: a tapped suggestion is offered its story', () => {
  let asA: SignedIn;
  let root = '';
  let first = '';
  const created: TestUser[] = [];
  const points: string[] = [];
  const planOf = async (id: string) => (await ok<{ story_plan: string }>(admin.from('clarify_drafts').select('story_plan').eq('id', id).single(), 'read draft')).story_plan;

  test.beforeAll(async () => {
    const a = await createTestUser({ name: `P1871 A ${RUN}` });
    created.push(a);
    expect((await admin.from('profiles').update({ is_verified: true }).eq('id', a.user.id)).error).toBeNull();
    asA = await signIn(a);
    await mirrorOf(asA);
    const file = await ok<Res>(asA.client.rpc('clarify_start_file', { p_name: 'talk.txt', p_text: 'women are better than men\n\nbecause they give birth' }), 'clarify_start_file');
    expect(file.status).toBe('started');
    root = file.thread_root_id;
    first = file.draft_id;
    // the press ends in suggestions: the run is refused, no point drafted
    expect((await admin.from('clarify_drafts').update({ state: 'refused', suggestions: ['Clarify whether giving birth matters'] }).eq('id', first)).error).toBeNull();
  });

  test.afterAll(async () => {
    if (points.length) await admin.from('points').delete().in('id', points);
    await deleteTestUsers(created.map((u) => u.user.id));
  });

  test('a point drafted from a tapped suggestion after a refused press gets the story offer', async () => {
    const r = await ok<Res>(asA.client.rpc('clarify_another', { p_thread_root: root, p_instruction: 'Clarify whether giving birth matters' }), 'clarify_another');
    expect(r.status).toBe('started');
    expect(await planOf(r.draft_id)).toBe('ask');
    // the run drafts its point
    const pt = await ok<{ id: string }>(admin.from('points').insert({ statement: `P1871 point ${RUN}`, first_validator_id: asA.userId, visibility: 'private', tags: [] }).select('id').single(), 'seed point');
    points.push(pt.id);
    expect((await admin.from('clarify_drafts').update({ state: 'done', point_id: pt.id }).eq('id', r.draft_id)).error).toBeNull();
  });

  test('"Another point" after a drafted point is unchanged: no extra offer', async () => {
    const r = await ok<Res>(asA.client.rpc('clarify_another', { p_thread_root: root, p_instruction: 'Clarify something else' }), 'clarify_another');
    expect(r.status).toBe('started');
    expect(await planOf(r.draft_id)).toBe('none');
  });
});
