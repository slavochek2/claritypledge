/**
 * @file p1871-suggestion-story-offer.spec.ts
 * @description P1871 (migration 20261217094709): a point drafted from a tapped Mirror suggestion (clarify_another with an instruction, after a press the
 * Mirror refused) takes the story plan that refused press made, so Publish offers its story like a direct press. Never a second offer: not after a
 * finished point (even one since deleted), and "Another point" without an instruction is unchanged. Calls the real RPCs as signed-in owners; the
 * refused and done states the edge function would write are set with the admin client, shaped like the prod rows of 2026-12-17.
 * P1874: the same for a reply typed in the thread instead of a tapped suggestion (clarify_message).
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin as admin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { signIn, ok, mirrorOf, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

type Res = { status: string; draft_id: string; thread_root_id: string; offer?: { kind?: string; state?: string } | null };
type Draft = { story_plan: string; offer_state: string; plan_lines: string[]; reason_line_ids: string[] };

test.describe('P1871: a tapped suggestion is offered its story', () => {
  const created: TestUser[] = [];
  const points: string[] = [];
  const draftOf = async (id: string) => ok<Draft>(admin.from('clarify_drafts').select('story_plan, offer_state, plan_lines, reason_line_ids').eq('id', id).single(), 'read draft');

  /** A signed-in owner with a Mirror and a file thread whose press the Mirror refused with suggestions (planned 'ask', as on prod). */
  async function refusedThread(verified: boolean): Promise<{ who: SignedIn; root: string }> {
    const u = await createTestUser({ name: `P1871 ${verified ? 'V' : 'U'} ${RUN}` });
    created.push(u);
    if (verified) expect((await admin.from('profiles').update({ is_verified: true }).eq('id', u.user.id)).error).toBeNull();
    const who = await signIn(u);
    await mirrorOf(who);
    const file = await ok<Res>(who.client.rpc('clarify_start_file', { p_name: 'talk.txt', p_text: 'women are better than men\n\nbecause they give birth' }), 'clarify_start_file');
    expect(file.status).toBe('started');
    const plan = verified ? 'ask' : 'none'; // the press is planned only for a verified owner
    expect((await admin.from('clarify_drafts').update({ state: 'refused', is_press: true, story_plan: plan, suggestions: ['Clarify whether giving birth matters'] }).eq('id', file.draft_id)).error).toBeNull();
    return { who, root: file.thread_root_id };
  }

  /** The run drafts the point, with the owner's position, as the edge function and the card would. */
  async function drafted(who: SignedIn, draftId: string): Promise<string> {
    const pt = await ok<{ id: string }>(admin.from('points').insert({ statement: `P1871 point ${RUN} ${points.length}`, first_validator_id: who.userId, visibility: 'private', tags: [] }).select('id').single(), 'seed point');
    points.push(pt.id);
    expect((await admin.from('point_positions').insert({ point_id: pt.id, user_id: who.userId, position: 'agree' })).error).toBeNull();
    expect((await admin.from('clarify_drafts').update({ state: 'done', point_id: pt.id }).eq('id', draftId)).error).toBeNull();
    return pt.id;
  }

  const tap = (who: SignedIn, root: string, instruction: string | null) =>
    ok<Res>(who.client.rpc('clarify_another', instruction ? { p_thread_root: root, p_instruction: instruction } : { p_thread_root: root }), 'clarify_another');

  const type = (who: SignedIn, root: string, text: string) =>
    ok<Res>(who.client.rpc('clarify_message', { p_thread_root: root, p_text: text }), 'clarify_message');

  test.afterAll(async () => {
    await deleteTestUsers(created.map((u) => u.user.id));
    if (points.length) expect((await admin.from('points').delete().in('id', points)).error).toBeNull();
  });

  test('a tapped suggestion after a refused press is offered its story on Publish; a later one is not', async () => {
    const { who, root } = await refusedThread(true);
    const r = await tap(who, root, 'Clarify whether giving birth matters');
    expect(r.status).toBe('started');
    expect((await draftOf(r.draft_id)).story_plan).toBe('ask'); // the bug: 'none'
    await drafted(who, r.draft_id);
    const pub = await ok<Res>(who.client.rpc('clarify_publish', { p_draft: r.draft_id, p_visibility: 'private' }), 'clarify_publish');
    expect(pub.offer?.kind).toBe('reason'); // the story offer, asked for its reason
    expect((await draftOf(r.draft_id)).offer_state).toBe('offered');

    const next = await tap(who, root, 'Clarify something else'); // a second suggestion in the same thread: no second offer
    expect((await draftOf(next.draft_id)).story_plan).toBe('none');
  });

  test('an unpublished point does not use up the offer; a published one, even deleted, does', async () => {
    const { who, root } = await refusedThread(true);
    const a = await tap(who, root, 'Clarify whether giving birth matters');
    await drafted(who, a.draft_id); // drafted, never published
    const b = await tap(who, root, 'Clarify something else');
    expect((await draftOf(b.draft_id)).story_plan).toBe('ask');
    const pt = await drafted(who, b.draft_id);
    await ok<Res>(who.client.rpc('clarify_publish', { p_draft: b.draft_id, p_visibility: 'private' }), 'clarify_publish');
    expect((await draftOf(a.draft_id)).offer_state).toBe('offered'); // one offer for every card from the press: publishing A later offers nothing
    expect((await admin.from('points').delete().eq('id', pt)).error).toBeNull(); // the draft's point_id becomes NULL
    const next = await tap(who, root, 'Clarify something else');
    expect((await draftOf(next.draft_id)).story_plan).toBe('none');
  });

  test('a later refused press in the same call thread is offered again (each press has its own offer)', async () => {
    const { who, root } = await refusedThread(true);
    const a = await tap(who, root, 'Clarify whether giving birth matters');
    await drafted(who, a.draft_id);
    await ok<Res>(who.client.rpc('clarify_publish', { p_draft: a.draft_id, p_visibility: 'private' }), 'clarify_publish'); // the first press's offer is used
    // a second recording press in the same thread, refused with suggestions, as on prod 2026-12-17 (rec_kind marks it a press)
    const first = await ok<Record<string, unknown>>(admin.from('clarify_drafts').select('owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id').eq('id', a.draft_id).single(), 'copy');
    const p2 = await ok<{ id: string; is_press: boolean }>(admin.from('clarify_drafts').insert({ ...first, rec_kind: 'room', rec_until: new Date().toISOString() }).select('id, is_press').single(), 'second press');
    expect(p2.is_press).toBe(true);
    expect((await admin.from('clarify_drafts').update({ state: 'refused', story_plan: 'ask' }).eq('id', p2.id)).error).toBeNull();
    const b = await tap(who, root, 'Clarify a new thing');
    expect((await draftOf(b.draft_id)).story_plan).toBe('ask');
  });

  test('a computed plan (lines picked) is carried over whole', async () => {
    const { who, root } = await refusedThread(true);
    const line = '00000000-0000-4000-8000-000000001871';
    const press = await ok<{ id: string }>(admin.from('clarify_drafts').select('id').eq('thread_root_id', root).eq('is_press', true).single(), 'press');
    expect((await admin.from('clarify_drafts').update({ story_plan: 'tick', plan_lines: [line], reason_line_ids: [line] }).eq('id', press.id)).error).toBeNull();
    const d = await draftOf((await tap(who, root, 'Clarify whether giving birth matters')).draft_id);
    expect([d.story_plan, d.plan_lines, d.reason_line_ids]).toEqual(['tick', [line], [line]]);
  });

  test('plain "Another point" and an unverified owner are unchanged', async () => {
    const v = await refusedThread(true);
    expect((await draftOf((await tap(v.who, v.root, null)).draft_id)).story_plan).toBe('none');
    const u = await refusedThread(false);
    expect((await draftOf((await tap(u.who, u.root, 'Clarify whether giving birth matters')).draft_id)).story_plan).toBe('none');
  });

  test('P1874: a typed reply after a refused press is offered its story on Publish; after a deleted published point it is not', async () => {
    const { who, root } = await refusedThread(true);
    const r = await type(who, root, 'Giving birth is why women matter more');
    expect(r.status).toBe('started');
    expect((await draftOf(r.draft_id)).story_plan).toBe('ask'); // the bug: 'none'
    const pt = await drafted(who, r.draft_id);
    const pub = await ok<Res>(who.client.rpc('clarify_publish', { p_draft: r.draft_id, p_visibility: 'private' }), 'clarify_publish');
    expect(pub.offer?.kind).toBe('reason');
    expect((await draftOf(r.draft_id)).offer_state).toBe('offered');
    const tapped = await tap(who, root, 'Clarify something else'); // the typed reply used up this press's offer for a tapped suggestion too
    expect((await draftOf(tapped.draft_id)).story_plan).toBe('none');
    expect((await admin.from('clarify_drafts').update({ state: 'refused' }).eq('id', tapped.draft_id)).error).toBeNull();
    expect((await admin.from('points').delete().eq('id', pt)).error).toBeNull(); // the draft's point_id becomes NULL
    expect((await draftOf((await type(who, root, 'Another thought')).draft_id)).story_plan).toBe('none');
  });

  test('P1874: a typed reply carries a computed plan over whole; an unverified owner gets none', async () => {
    const { who, root } = await refusedThread(true);
    const line = '00000000-0000-4000-8000-000000001874';
    expect((await admin.from('clarify_drafts').update({ story_plan: 'tick', plan_lines: [line], reason_line_ids: [line] }).eq('thread_root_id', root).eq('is_press', true)).error).toBeNull();
    const d = await draftOf((await type(who, root, 'Giving birth is why women matter more')).draft_id);
    expect([d.story_plan, d.plan_lines, d.reason_line_ids]).toEqual(['tick', [line], [line]]);
    const u = await refusedThread(false);
    expect((await draftOf((await type(u.who, u.root, 'Giving birth is why women matter more')).draft_id)).story_plan).toBe('none');
  });

  test('P1874: a press whose offer was used stays used when its story is deleted, for a typed reply and a tapped suggestion', async () => {
    const { who, root } = await refusedThread(true);
    // the press made its story at once (nothing to claim, a reason found) and the owner deleted it: only the press still says so
    expect((await admin.from('clarify_drafts').update({ story_plan: 'tick', offer_state: 'offered' }).eq('thread_root_id', root).eq('is_press', true)).error).toBeNull();
    const typed = await type(who, root, 'Giving birth is why women matter more');
    expect((await draftOf(typed.draft_id)).story_plan).toBe('none');
    expect((await admin.from('clarify_drafts').update({ state: 'refused' }).eq('id', typed.draft_id)).error).toBeNull();
    expect((await draftOf((await tap(who, root, 'Clarify whether giving birth matters')).draft_id)).story_plan).toBe('none');
  });
});
