/**
 * @file p1632-db-schema.spec.ts
 * @description P1632 (migrations 20261203163100 to 20261203163133): stories in Clarify. Checks over the real API, as two real signed-in people, that the new columns, tables and RPCs
 * are there, that the owner reads their own rows, and that a second account reads none. The detailed checks are in supabase/tests/p1632_*.sql.
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin as admin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { signIn, ok, mirrorOf, RUN, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

type Res = { status: string; code?: string; draft_id: string; source_id: string; thread_root_id: string; story_id: string; [k: string]: unknown };

const DRAFT_COLUMNS = 'kind, story_text, story_tags, link_point_id, link_story_id, doc_id, published_story_id, story_published_at, cited_line_ids, ticked_line_ids, offer_state, offer_kind, reply_text, story_plan, waiting, visibility_locked';
const SOURCE_COLUMNS = 'id, owner_id, thread_root_id, kind, name, chars_total, chars_kept, cut, mode, created_at, expires_at';

test.describe('P1632: stories in Clarify, schema and access', () => {
  let asA: SignedIn;
  let asB: SignedIn;
  let mirror = '';
  let file: Res;
  const created: TestUser[] = [];
  const rpc = async (who: SignedIn, fn: string, args: Record<string, unknown> = {}) => ok<Res>(who.client.rpc(fn, args), fn);

  test.beforeAll(async () => {
    const a = await createTestUser({ name: `P1632 A ${RUN}` });
    const b = await createTestUser({ name: `P1632 B ${RUN}` });
    created.push(a, b);
    const { error } = await admin.from('profiles').update({ is_verified: true }).eq('id', a.user.id);
    expect(error).toBeNull();
    asA = await signIn(a);
    asB = await signIn(b);
    mirror = await mirrorOf(asA);
    file = await rpc(asA, 'clarify_start_file', { p_name: 'talk.txt', p_text: 'first line\n\nsecond line' });
  });

  test.afterAll(async () => {
    await deleteTestUsers(created.map((u) => u.user.id));
  });

  test('a file starts a draft; the owner reads it, the second account reads nothing', async () => {
    expect(file.status).toBe('started');
    const reads = async (who: SignedIn) => {
      const sources = await who.client.from('clarify_sources').select(SOURCE_COLUMNS).eq('id', file.source_id);
      const lines = await who.client.from('clarify_source_lines').select('id, source_id, owner_id, n, text').eq('source_id', file.source_id);
      const drafts = await who.client.from('clarify_drafts').select(DRAFT_COLUMNS).eq('id', file.draft_id);
      for (const r of [sources, lines, drafts]) expect(r.error).toBeNull();
      return [sources.data?.length, lines.data?.length, drafts.data?.length];
    };
    expect(await reads(asA)).toEqual([1, 2, 1]); // CONTROL: the same queries find rows for the owner
    expect(await reads(asB)).toEqual([0, 0, 0]);
  });

  test('server-only columns and every write are refused, to the owner too', async () => {
    for (const column of ['source_file_id', 'reason_line_ids', 'plan_lines', 'owner_line_ids', 'basis_draft_id', 'prior_draft_id', 'plan_group', 'source_ids', 'partner_lost', 'reply_message_id', 'owes_takeaway']) {
      expect((await asA.client.from('clarify_drafts').select(column).limit(1)).error?.code, column).toBe('42501');
    }
    expect((await asA.client.from('clarify_topic_sets').select('has_reasons').limit(1)).error?.code).toBe('42501');
    expect((await asA.client.from('clarify_source_lines').select('speaker').limit(1)).error?.code).toBe('42501');
    expect((await asA.client.from('clarify_source_lines').select('end_pos').limit(1)).error?.code).toBe('42501');
    expect((await asA.client.from('clarify_sources').select('owner_label').limit(1)).error?.code).toBe('42501');
    expect((await asA.client.from('clarify_sources').update({ name: 'x' }).eq('id', file.source_id)).error?.code).toBe('42501');
    expect((await asA.client.from('clarify_drafts').update({ story_text: 'x' }).eq('id', file.draft_id)).error?.code).toBe('42501');
  });

  test('Share a Story takes 10,000 characters; the thread read carries the new fields', async () => {
    await admin.from('clarify_drafts').update({ state: 'failed' }).eq('id', file.draft_id);
    const start = await rpc(asA, 'clarify_start_story', { p_kind: 'story' });
    expect(start.status).toBe('started');
    expect((await asB.client.from('clarify_thread_starts').select('root_id').eq('root_id', start.thread_root_id)).data).toEqual([]);
    expect((await asA.client.from('clarify_thread_starts').select('root_id').eq('root_id', start.thread_root_id)).data).toHaveLength(1);
    const text = 'word '.repeat(1999) + 'end';
    const sent = await rpc(asA, 'clarify_message', { p_thread_root: start.thread_root_id, p_text: text });
    expect(sent.status).toBe('started');
    const thread = (await rpc(asA, 'get_clarify_thread', { p_thread_root: start.thread_root_id })) as unknown as { drafts: Record<string, unknown>[] };
    expect(thread.drafts[0]).toMatchObject({ id: sent.draft_id, kind: 'point', reply_text: text });
    await admin.from('clarify_drafts').update({ state: 'failed' }).eq('id', sent.draft_id);
  });

  test('a private story publishes once; another account cannot publish it', async () => {
    const root = (await rpc(asA, 'clarify_start_story', { p_kind: 'story' })).thread_root_id;
    const { data, error } = await admin.from('clarify_drafts').insert({
      owner_id: created[0].user.id, mirror_conversation_id: mirror, thread_root_id: root, source_conversation_id: mirror, source_message_id: root,
      kind: 'story', state: 'done', story_text: `P1632 ${RUN} my story`,
    }).select('id').single();
    expect(error).toBeNull();
    const args = { p_draft: data?.id, p_client_id: randomUUID(), p_visibility: 'private' };
    expect((await asB.client.rpc('clarify_story_publish', args)).error?.code).toBe('42501');
    const first = await rpc(asA, 'clarify_story_publish', args);
    expect(first).toMatchObject({ status: 'published', visibility: 'private', linked: false });
    expect(await rpc(asA, 'clarify_story_publish', args)).toMatchObject({ status: 'already', story_id: first.story_id });
    expect((await asB.client.from('stories').select('id').eq('id', first.story_id)).data).toEqual([]);
  });
});
