// e2e-exclusive: parks and restores the TEST server's single admin account, so no other spec may run beside it.
/**
 * @file p1763-report-decisions.spec.ts
 * @description P1763 decisions on the real TEST database: what other people see after Remove, what a restricted
 * person can still do, and that Undo gives both back. TEST allows one admin, so it is parked and always restored.
 */
import { test, expect } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { ok, purgeChatFor, signIn } from '../helpers/test-chat';
import { createTestStory } from '../helpers/test-story';
import { createTestPoint, deleteTestPoint } from '../helpers/test-point';
import { createTestDoc, createTestLetter, createTestStorySnapshot, deleteTestLetter, getTestStoryVersionId, sealTestLetter } from '../helpers/test-letter';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestMembership, createTestOrganization, deleteTestOrganization } from '../helpers/test-organization';

const GONE = 'Removed by Clarity Pledge';

test.describe('P1763 decisions', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(120_000);
  let admin: TestUser;
  let author: TestUser;
  let reporter: TestUser;
  let a: SupabaseClient;
  let w: SupabaseClient;
  let r: SupabaseClient;
  let parked: string | null = null;

  test.beforeAll(async () => {
    admin = await createTestUser({ withProfile: true });
    author = await createTestUser({ withProfile: true });
    reporter = await createTestUser({ withProfile: true });
    [a, w, r] = (await Promise.all([admin, author, reporter].map((u) => signIn(u)))).map((s) => s.client);
    const now = await supabaseAdmin.from('profiles').select('id').eq('is_admin', true).maybeSingle();
    expect(now.error).toBeNull();
    parked = (now.data?.id as string | undefined) ?? null;
    if (parked) await supabaseAdmin.from('profiles').update({ is_admin: false }).eq('id', parked);
    expect((await supabaseAdmin.from('profiles').update({ is_admin: true }).eq('id', admin.user.id)).error).toBeNull();
  });
  test.afterAll(async () => {
    if (admin) await supabaseAdmin.from('profiles').update({ is_admin: false }).eq('id', admin.user.id);
    if (parked) {
      const back = await supabaseAdmin.from('profiles').update({ is_admin: true }).eq('id', parked).select('id');
      if (back.error || back.data?.length !== 1) throw new Error(`P1763 did NOT restore the TEST admin: ${back.error?.message}`);
    }
    if (reporter) await supabaseAdmin.from('reports').delete().eq('reporter_id', reporter.user.id);
    for (const u of [reporter, author, admin]) if (u) await deleteTestUser(u.user.id);
  });

  const report = async (kind: string, id: string) => {
    const sent = await r.rpc('submit_report', { p_kind: kind, p_item_id: id, p_reason: 'spam', p_note: null });
    expect(sent.data).toMatchObject({ ok: true });
    return (await supabaseAdmin.from('reports').select('id').eq('reference', (sent.data as { reference: string }).reference).single()).data!.id as string;
  };
  const decide = (id: string, status: string) => a.rpc('admin_decide_report', { p_id: id, p_status: status });
  const inForce = async (id: string) =>
    ((await a.rpc('admin_list_removed')).data as { item_id: string }[]).some((x) => x.item_id === id);

  /** Remove through the report, check what another person reads, undo, and check it came back. */
  const roundTrip = async (kind: string, id: string, read: () => Promise<unknown>, gone: unknown) => {
    const before = await read();
    const rep = await report(kind, id);
    expect((await decide(rep, 'removed')).error).toBeNull();
    expect(await read()).toEqual(gone);
    expect(await inForce(id)).toBe(true);
    expect((await r.rpc('my_reports')).data).toContainEqual(expect.objectContaining({ status: 'removed' }));
    // An old tab cannot turn one decision into another.
    expect((await decide(rep, 'no_action')).error).not.toBeNull();
    expect((await decide(rep, 'open')).error).toBeNull();
    expect(await read()).toEqual(before);
    expect(await inForce(id)).toBe(false);
    expect((await supabaseAdmin.from('reports').select('status').eq('id', rep).single()).data!.status).toBe('open');
  };
  const one = async (c: SupabaseClient, table: string, cols: string, id: string) =>
    (await c.from(table).select(cols).eq('id', id).maybeSingle()).data as unknown;

  test('a story: others and its author see the notice, undo brings it back', async () => {
    const s = await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 words' });
    await roundTrip('story', s.id, () => one(r, 'stories', 'content', s.id), { content: GONE });
    const rep = await supabaseAdmin.from('reports').select('id').eq('item_id', s.id).single();
    expect((await decide(rep.data!.id, 'removed')).error).toBeNull();
    expect(await one(w, 'stories', 'content', s.id)).toEqual({ content: GONE });
    expect((await w.from('report_removals').select('*')).error?.code).toBe('42501'); // the original is the admin's only
    expect((await w.from('stories').update({ content: 'again' }).eq('id', s.id)).error).not.toBeNull();
    expect((await decide(rep.data!.id, 'open')).error).toBeNull();
  });

  test('a point', async () => {
    const p = await createTestPoint(author.user.id);
    try {
      await roundTrip('point', p.id, () => one(r, 'points', 'statement', p.id), { statement: GONE });
    } finally {
      await deleteTestPoint(p.id);
    }
  });

  test('a profile', async () => {
    const id = author.user.id;
    await roundTrip('profile', id, () => one(r, 'profiles', 'name, bio, avatar_url', id), { name: GONE, bio: null, avatar_url: null });
  });

  test('a sent letter', async () => {
    const doc = await createTestDoc(author.user.id);
    const letter = await createTestLetter(author.user.id, doc.id, { mode: 'one-to-many' });
    try {
      const s = await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 in a letter' });
      await createTestStorySnapshot(letter.id, s.id, await getTestStoryVersionId(s.id), {});
      await sealTestLetter(letter.id);
      const read = async () => (await supabaseAdmin.from('clarity_docs').select('title').eq('id', doc.id).single()).data;
      await roundTrip('letter', letter.id, read, { title: GONE });
    } finally {
      await deleteTestLetter(letter.id);
      await supabaseAdmin.from('clarity_docs').delete().eq('id', doc.id);
    }
  });

  test('a chat message: it and its forwards show the notice, undo brings all back', async () => {
    // Two people may chat only when they share something; an organisation is the simplest.
    const org = await createTestOrganization({ name: 'P1763 chat' });
    await createTestMembership(org.id, author.user.id);
    await createTestMembership(org.id, reporter.user.id);
    let conv = '';
    try {
      conv = await ok<string>(w.rpc('start_dm', { p_other: reporter.user.id }), 'start a chat');
      const msg = (await ok<{ id: string }>(w.rpc('send_chat_message', { p_conversation: conv, p_body: 'P1763 chat words' }), 'send')).id;
      const early = (await ok<{ id: string }>(r.rpc('forward_chat_message', { p_source: msg, p_target_conversation: conv }), 'forward')).id;
      const body = (id: string) => one(r, 'chat_messages', 'body, forward_snapshot', id).then((x) => {
        const row = x as { body: string | null; forward_snapshot: { body?: string } | null };
        return row.forward_snapshot ? row.forward_snapshot.body : row.body;
      });
      const rep = await report('chat_message', msg);
      expect((await decide(rep, 'removed')).error).toBeNull();
      expect(await body(msg)).toBe(GONE);
      expect(await body(early)).toBe(GONE);
      // Forwarded while removed: it carries the notice now, and the words after Undo.
      const late = (await ok<{ id: string }>(r.rpc('forward_chat_message', { p_source: msg, p_target_conversation: conv }), 'forward while removed')).id;
      expect(await body(late)).toBe(GONE);
      expect((await decide(rep, 'open')).error).toBeNull();
      for (const id of [msg, early, late]) expect(await body(id)).toBe('P1763 chat words');
    } finally {
      await purgeChatFor([author.user.id, reporter.user.id], conv ? [conv] : []);
      await deleteTestOrganization(org.id);
    }
  });

  test('a deleted account\'s name stays out of a Clarify title after another removal is undone', async () => {
    const x = await createTestUser({ withProfile: true });
    const org = await createTestOrganization({ name: 'P1763 title' });
    await createTestMembership(org.id, x.user.id);
    await createTestMembership(org.id, reporter.user.id);
    let conv = '';
    const made: string[] = [];
    try {
      const xc = (await signIn(x)).client;
      const xName = `P1763 Xavier ${crypto.randomUUID().slice(0, 8)}`;
      expect((await supabaseAdmin.from('profiles').update({ name: xName }).eq('id', x.user.id)).error).toBeNull();
      conv = await ok<string>(xc.rpc('start_dm', { p_other: reporter.user.id }), 'start a chat');
      const mine = (await ok<{ id: string }>(r.rpc('send_chat_message', { p_conversation: conv, p_body: 'P1763 title words' }), 'send')).id;
      const copy = (await ok<{ id: string; forward_snapshot: { conversation_title: string } }>(r.rpc('clarify_chat_message', { p_source: mine }), 'clarify'));
      expect(copy.forward_snapshot.conversation_title, 'control: the copy is titled with X').toBe(xName);
      const snap = async () => (await supabaseAdmin.from('chat_messages').select('forward_snapshot').eq('id', copy.id).single()).data!.forward_snapshot as Record<string, unknown>;
      // X reports the reporter's message; the reporter reports X. Both removed.
      const sent = await xc.rpc('submit_report', { p_kind: 'chat_message', p_item_id: mine, p_reason: 'spam', p_note: null });
      expect(sent.data).toMatchObject({ ok: true });
      const msgRep = (await supabaseAdmin.from('reports').select('id').eq('reference', (sent.data as { reference: string }).reference).single()).data!.id as string;
      made.push(msgRep);
      expect((await decide(msgRep, 'removed')).error).toBeNull();
      const profRep = await report('profile', x.user.id);
      made.push(profRep);
      expect((await decide(profRep, 'removed')).error).toBeNull();
      expect((await snap()).conversation_title).toBe(GONE);
      // The risky state: the kept original of this copy still holds X's name.
      const kept = await supabaseAdmin.from('report_removed_forwards').select('base').eq('message_id', copy.id).maybeSingle();
      expect(kept.error).toBeNull();
      expect(JSON.stringify(kept.data?.base), 'control: the kept original names X').toContain(xName);
      // X deletes the account, then the other removal is undone.
      expect((await xc.rpc('erase_my_account')).error).toBeNull();
      expect(JSON.stringify(await snap()), 'after erasure').not.toContain(xName);
      expect((await decide(msgRep, 'open')).error).toBeNull();
      const after = await snap();
      expect(after.body, 'undo brought the words back').toBe('P1763 title words');
      expect(JSON.stringify(after), 'X\'s name never returns').not.toContain(xName);
      expect(after.conversation_title).toBe('Deleted user');
    } finally {
      // Erasure clears the reporter's id, so the rows are found by their own ids.
      if (made.length) await supabaseAdmin.from('reports').delete().in('id', made);
      await purgeChatFor([x.user.id, reporter.user.id], conv ? [conv] : []);
      await deleteTestOrganization(org.id);
      await deleteTestUser(x.user.id).catch(() => undefined);
    }
  });

  test('12 months after the decision the kept original is deleted and the notice stays; a younger one is kept', async () => {
    const org = await createTestOrganization({ name: 'P1763 expiry' });
    await createTestMembership(org.id, author.user.id);
    await createTestMembership(org.id, reporter.user.id);
    let conv = '';
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    try {
      const old = await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 old words' });
      const young = await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 young words' });
      conv = await ok<string>(w.rpc('start_dm', { p_other: reporter.user.id }), 'start a chat');
      const msg = (await ok<{ id: string }>(w.rpc('send_chat_message', { p_conversation: conv, p_body: 'P1763 old chat' }), 'send')).id;
      const fwd = (await ok<{ id: string }>(r.rpc('forward_chat_message', { p_source: msg, p_target_conversation: conv }), 'forward')).id;
      const reps = { old: await report('story', old.id), young: await report('story', young.id), msg: await report('chat_message', msg) };
      for (const id of Object.values(reps)) expect((await decide(id, 'removed')).error).toBeNull();
      const age = async (kind: string, item: string, rep: string, days: number) => {
        expect((await supabaseAdmin.from('report_removals').update({ removed_at: ago(days) }).eq('kind', kind).eq('item_id', item)).error).toBeNull();
        expect((await supabaseAdmin.from('reports').update({ decided_at: ago(days) }).eq('id', rep)).error).toBeNull();
      };
      await age('story', old.id, reps.old, 400);
      await age('story', young.id, reps.young, 330);
      await age('chat_message', msg, reps.msg, 400);
      expect((await supabaseAdmin.rpc('reports_daily')).error).toBeNull();
      const kept = async (kind: string, item: string) =>
        JSON.stringify((await supabaseAdmin.from('report_removals').select('original').eq('kind', kind).eq('item_id', item)).data);
      expect(await kept('story', old.id), 'the old original is deleted').not.toContain('P1763 old words');
      expect(await kept('chat_message', msg), 'the old message original is deleted').not.toContain('P1763 old chat');
      expect(await kept('story', young.id), 'control: an original under 12 months is kept').toContain('P1763 young words');
      // Still removed: its author cannot write the words back.
      expect((await w.from('stories').update({ content: 'P1763 old words again' }).eq('id', old.id)).error, 'the guard stays').not.toBeNull();
      expect(await one(w, 'stories', 'content', old.id), 'the author reads the notice too').toEqual({ content: GONE });
      expect(await one(r, 'stories', 'content', old.id)).toEqual({ content: GONE });
      expect(await one(r, 'stories', 'content', young.id)).toEqual({ content: GONE });
      const fw = (await supabaseAdmin.from('chat_messages').select('body, forward_snapshot').eq('id', fwd).single()).data!;
      expect((fw.forward_snapshot as { body: string }).body, 'the forward keeps the notice').toBe(GONE);
      const base = await supabaseAdmin.from('report_removed_forwards').select('base').eq('message_id', fwd);
      expect(JSON.stringify(base.data), 'no copy of the words is left').not.toContain('P1763 old chat');
      expect(JSON.stringify(fw), 'nor in the forward').not.toContain('P1763 old chat');
      expect((await supabaseAdmin.from('reports').select('id').in('id', [reps.old, reps.msg])).data, 'the old reports go too').toEqual([]);
      // Removed for good: not in the list of what can be undone, and Undo does nothing.
      expect(await inForce(old.id), 'an expired removal is not offered for Undo').toBe(false);
      expect(await inForce(young.id)).toBe(true);
      expect((await a.rpc('admin_restore_item', { p_kind: 'story', p_item_id: old.id })).error).toBeNull();
      expect(await one(r, 'stories', 'content', old.id)).toEqual({ content: GONE });
      expect((await w.from('stories').update({ content: 'P1763 old words again' }).eq('id', old.id)).error, 'still guarded after Undo').not.toBeNull();
      // A newer report on it can still be decided and reopened.
      const again = await report('story', old.id);
      expect((await decide(again, 'removed')).error).toBeNull();
      expect((await decide(again, 'open')).error, 'reopening is not blocked').toBeNull();
      expect(await one(r, 'stories', 'content', old.id)).toEqual({ content: GONE });
      // Leave TEST as it was: the stub goes with its row, as account deletion does.
      expect((await supabaseAdmin.from('report_removals').delete().eq('kind', 'story').eq('item_id', old.id)).error).toBeNull();
      expect((await decide(reps.young, 'open')).error).toBeNull();
      expect(await one(r, 'stories', 'content', young.id)).toEqual({ content: 'P1763 young words' });
    } finally {
      await purgeChatFor([author.user.id, reporter.user.id], conv ? [conv] : []);
      await deleteTestOrganization(org.id);
    }
  });

  test('a restricted person reads but does not publish; undo gives it back', async () => {
    const s = await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 before' });
    const rep = await report('profile', author.user.id);
    const edit = (words: string) => w.from('stories').update({ content: words }).eq('id', s.id).select('content');
    expect((await decide(rep, 'restricted')).error).toBeNull();
    expect((await w.rpc('am_i_restricted')).data).toBe(true);
    expect((await r.rpc('am_i_restricted')).data).toBe(false);
    expect((await edit('P1763 refused')).error?.hint).toBe('p1763_restricted');
    expect((await w.from('profiles').update({ bio: 'no' }).eq('id', author.user.id)).error?.hint).toBe('p1763_restricted');
    expect(await one(w, 'stories', 'content', s.id)).toEqual({ content: 'P1763 before' });
    expect((await w.from('account_restrictions').select('*')).error?.code).toBe('42501');
    expect((await decide(rep, 'open')).error).toBeNull();
    expect((await w.rpc('am_i_restricted')).data).toBe(false);
    expect((await edit('P1763 after')).data).toEqual([{ content: 'P1763 after' }]);
  });

  test('if the step fails, the report stays open and can be decided again', async () => {
    const rep = await report('profile', author.user.id);
    await supabaseAdmin.from('reports').update({ reported_id: admin.user.id }).eq('id', rep);
    expect((await decide(rep, 'restricted')).error).not.toBeNull(); // an admin cannot be restricted
    expect((await supabaseAdmin.from('reports').select('status').eq('id', rep).single()).data!.status).toBe('open');
    expect((await decide(rep, 'no_action')).error).toBeNull();
  });

  test('nobody else can undo or list', async () => {
    for (const c of [w, r]) {
      for (const fn of ['admin_list_removed', 'admin_list_restricted']) expect((await c.rpc(fn)).error, fn).not.toBeNull();
      expect((await c.rpc('admin_restore_item', { p_kind: 'profile', p_item_id: author.user.id })).error).not.toBeNull();
      expect((await c.rpc('admin_unrestrict_person', { p_profile_id: author.user.id })).error).not.toBeNull();
    }
  });
});
