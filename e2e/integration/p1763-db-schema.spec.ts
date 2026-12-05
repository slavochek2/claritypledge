/**
 * @file p1763-db-schema.spec.ts
 * @description P1763 reports, against the real TEST database: who may report what, what the reporter gets back,
 * what nobody may read, and the daily cap.
 */
import { test, expect } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { ok, purgeChatFor, signIn, sleep } from '../helpers/test-chat';
import { createTestMembership, createTestOrganization, deleteTestOrganization } from '../helpers/test-organization';
import { createTestStory } from '../helpers/test-story';
import { createTestPoint, deleteTestPoint } from '../helpers/test-point';
import {
  createTestDelivery, createTestDoc, createTestLetter, createTestStorySnapshot, deleteTestLetter, getTestStoryVersionId, sealTestLetter,
} from '../helpers/test-letter';
import { supabaseAdmin } from '../helpers/supabase-admin';

const MISSING = '00000000-0000-0000-0000-000000000001';
const newClient = () =>
  createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

const signedIn = async (u: TestUser): Promise<SupabaseClient> => (await signIn(u)).client;

test.describe('P1763 reports', () => {
  test.setTimeout(90_000);
  let author: TestUser;
  let reporter: TestUser;
  let pub: string;
  let priv: string;

  test.beforeEach(async () => {
    author = await createTestUser({ withProfile: true });
    reporter = await createTestUser({ withProfile: true });
    pub = (await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 public' })).id;
    priv = (await createTestStory(author.user.id, { visibility: 'private', content: 'P1763 private' })).id;
  });
  test.afterEach(async () => {
    await supabaseAdmin.from('reports').delete().eq('reporter_id', reporter.user.id);
    await deleteTestUser(reporter.user.id);
    await deleteTestUser(author.user.id);
  });

  const send = async (c: SupabaseClient, id: string, kind = 'story') => {
    const { data, error } = await c.rpc('submit_report', { p_kind: kind, p_item_id: id, p_reason: 'spam', p_note: 'n' });
    expect(error).toBeNull();
    return data as { ok: boolean; code: string; reference: string | null };
  };

  test('a visible item is reported once; hidden and missing get the same reply', async () => {
    const c = await signedIn(reporter);
    const first = await send(c, pub);
    expect(first).toMatchObject({ ok: true, code: 'sent' });
    expect((await send(c, pub)).reference).toBe(first.reference);
    const hidden = await send(c, priv);
    expect(hidden).toEqual(await send(c, MISSING));
    expect(hidden).toMatchObject({ ok: false, code: 'not_available', reference: null });
    expect((await send(c, reporter.user.id, 'profile')).code).toBe('not_available');

    const mine = await c.rpc('my_reports');
    expect(mine.error).toBeNull();
    expect(mine.data).toHaveLength(1);
    expect(Object.keys(mine.data![0]).sort()).toEqual(['created_at', 'reason', 'reference', 'status']);

    // After a decision the same item can be reported again.
    const decided = await supabaseAdmin.from('reports')
      .update({ status: 'no_action', decided_at: new Date().toISOString() }).eq('reference', first.reference!).select('id');
    expect(decided.data).toHaveLength(1);
    expect((await send(c, pub)).reference).not.toBe(first.reference);

    // A repeat checks the item again. Story and point visibility cannot change, so the item is removed here;
    // losing access to a chat is not covered by this test.
    const point = await createTestPoint(author.user.id);
    expect((await send(c, point.id, 'point')).code).toBe('sent');
    await deleteTestPoint(point.id);
    expect((await send(c, point.id, 'point')).code).toBe('not_available');
  });

  test('nobody but the admin reads or decides', async () => {
    const c = await signedIn(reporter);
    expect((await send(c, pub)).ok).toBe(true);
    const stranger = await createTestUser({ withProfile: true });
    try {
    for (const who of [c, await signedIn(author), await signedIn(stranger), newClient()]) {
      for (const table of ['reports', 'report_attempts']) {
        expect((await who.from(table).select('*')).error?.code, table).toBe('42501');
      }
      expect((await who.rpc('admin_list_reports')).error).not.toBeNull();
      expect((await who.rpc('admin_decide_report', { p_id: MISSING, p_status: 'removed' })).error).not.toBeNull();
      expect((await who.rpc('_report_read', { p_kind: 'story', p_item_id: pub })).error).not.toBeNull();
    }
    expect((await newClient().rpc('submit_report', { p_kind: 'story', p_item_id: pub, p_reason: 'spam' })).error).not.toBeNull();
    for (const u of [author, stranger]) {
      const theirs = await (await signedIn(u)).rpc('my_reports');
      expect(theirs.error).toBeNull();
      expect(theirs.data).toEqual([]);
    }
    } finally {
      await deleteTestUser(stranger.user.id);
    }
  });

  test('no live event about a report reaches the reporter or the reported person', async () => {
    const org = await createTestOrganization({ name: 'P1763 live' });
    await createTestMembership(org.id, author.user.id);
    await createTestMembership(org.id, reporter.user.id);
    const [w, r] = [await signedIn(author), await signedIn(reporter)];
    let conv = '';
    const seen: Record<string, number> = { reports_r: 0, reports_w: 0, chat_r: 0 };
    const channels = [
      r.channel(`p1763-r-${crypto.randomUUID()}`).on('postgres_changes', { event: '*', schema: 'public', table: 'reports' }, () => { seen.reports_r++; }),
      w.channel(`p1763-w-${crypto.randomUUID()}`).on('postgres_changes', { event: '*', schema: 'public', table: 'reports' }, () => { seen.reports_w++; }),
    ];
    try {
      conv = await ok<string>(w.rpc('start_dm', { p_other: reporter.user.id }), 'start a chat');
      channels.push(r.channel(`p1763-c-${crypto.randomUUID()}`).on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `conversation_id=eq.${conv}` }, () => { seen.chat_r++; }));
      await Promise.all(channels.map((ch) => new Promise<void>((done, fail) => ch.subscribe((st) => {
        if (st === 'SUBSCRIBED') done(); else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') fail(new Error(st));
      }))));
      // Each round writes reports (insert, update, delete) and then a chat line. The first writes after SUBSCRIBED can
      // be missed, so rounds repeat until two chat lines arrived: the report writes of the second were seen by a live stream.
      for (let round = 0; round < 20 && seen.chat_r < 2; round++) {
        const before = seen.chat_r;
        const msg = (await ok<{ id: string }>(w.rpc('send_chat_message', { p_conversation: conv, p_body: `P1763 live ${round}` }), 'send')).id;
        expect((await send(r, msg, 'chat_message')).ok).toBe(true);
        const ids = (await supabaseAdmin.from('reports').select('id').eq('reporter_id', reporter.user.id)).data!.map((x) => x.id as string);
        expect((await supabaseAdmin.from('reports').update({ status: 'no_action', decided_at: new Date().toISOString() }).in('id', ids)).error).toBeNull();
        expect((await supabaseAdmin.from('reports').delete().in('id', ids)).error).toBeNull();
        await ok(w.rpc('send_chat_message', { p_conversation: conv, p_body: `P1763 marker ${round}` }), 'marker');
        for (let i = 0; i < 12 && seen.chat_r === before; i++) await sleep(250);
      }
      await sleep(1500);
      expect(seen.chat_r, 'control: live events reach this client').toBeGreaterThanOrEqual(2);
      expect(seen.reports_r, 'the reporter gets no live event about a report').toBe(0);
      expect(seen.reports_w, 'the reported person gets no live event about a report').toBe(0);
    } finally {
      for (const ch of channels) await ch.unsubscribe();
      await purgeChatFor([author.user.id, reporter.user.id], conv ? [conv] : []);
      await deleteTestOrganization(org.id);
    }
  });

  test('new, repeat, missing and not visible attempts all use up the same 20', async () => {
    const c = await signedIn(reporter);
    const kinds = [() => send(c, pub), () => send(c, pub), () => send(c, MISSING), () => send(c, priv)];
    for (let i = 0; i < 20; i++) expect((await kinds[i % 4]()).code).not.toBe('daily_limit');
    expect((await send(c, author.user.id, 'profile')).code).toBe('daily_limit');
    const rows = await supabaseAdmin.from('report_attempts').select('user_id').eq('user_id', reporter.user.id);
    expect(rows.data, "a refusal at the cap is not stored, so it cannot extend the day").toHaveLength(20);
  });

  test('real account deletion, of the reported person while a report is sent, and of the reporter', async () => {
    const c = await signedIn(reporter);
    const w = await signedIn(author);
    const first = await send(c, pub);
    expect(first.ok).toBe(true);
    // The reported person deletes the account while the reporter sends a second report about them.
    const [erase, during] = await Promise.all([w.rpc('erase_my_account'), c.rpc('submit_report', { p_kind: 'profile', p_item_id: author.user.id, p_reason: 'spam', p_note: 'about them' })]);
    expect(erase.error).toBeNull();
    expect(during.error).toBeNull();
    const about = await supabaseAdmin.from('reports').select('reported_id, item_id, copy, note, status').eq('reporter_id', reporter.user.id);
    expect(about.error).toBeNull();
    for (const row of about.data!) {
      expect(row, 'nothing about the person who left').toMatchObject({ reported_id: null, item_id: null, copy: null, note: null });
    }
    expect(about.data!.length).toBeGreaterThan(0);
    await supabaseAdmin.from('reports').delete().eq('reporter_id', reporter.user.id);
    // The reporter deletes the account: the report stays, without the reporter or the note.
    const other = await createTestUser({ withProfile: true });
    try {
      const pt = await createTestPoint(other.user.id);
      const sent = await send(c, pt.id, 'point');
      expect(sent.ok).toBe(true);
      expect((await c.rpc('erase_my_account')).error).toBeNull();
      const kept = await supabaseAdmin.from('reports').select('reporter_id, note, reported_id').eq('reference', sent.reference!);
      expect(kept.data).toEqual([{ reporter_id: null, note: null, reported_id: other.user.id }]);
      await supabaseAdmin.from('reports').delete().eq('reference', sent.reference!);
      await deleteTestPoint(pt.id);
    } finally {
      await deleteTestUser(other.user.id);
    }
  });

  test('every attempt counts, and two at the cap keep only one', async () => {
    const c = await signedIn(reporter);
    for (let i = 0; i < 19; i++) expect((await send(c, MISSING)).code).toBe('not_available');
    const codes = (await Promise.all([send(c, pub), send(c, author.user.id, 'profile')])).map((r) => r.code).sort();
    expect(codes).toEqual(['daily_limit', 'sent']);
  });

  test('when the reported person leaves, the copy, note and item id go', async () => {
    const c = await signedIn(reporter);
    const { reference } = await send(c, pub);
    const cleared = await supabaseAdmin.from('reports').update({ reported_id: null }).eq('reference', reference!)
      .select('copy, note, item_id, status');
    expect(cleared.error).toBeNull();
    expect(cleared.data).toEqual([{ copy: null, note: null, item_id: null, status: 'already_gone' }]);
  });

  test('the daily job closes gone items after six days and deletes 12 months after the decision', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const base = { reporter_id: reporter.user.id, kind: 'story', reason: 'spam', decided_at: null as string | null };
    const row = (o: Record<string, unknown>) => ({ ...base, status: 'open', created_at: ago(0), ...o });
    const made = await supabaseAdmin.from('reports').insert([
      row({ item_id: pub, created_at: ago(8) }),
      // Old report, item first found gone by this run: six days are left.
      row({ item_id: crypto.randomUUID(), created_at: ago(40) }),
      row({ item_id: crypto.randomUUID(), created_at: ago(8), gone_at: ago(7) }),
      // Found gone once, but the item is there again: the six days start over.
      row({ item_id: priv, created_at: ago(8), gone_at: ago(5) }),
      row({ item_id: priv, status: 'no_action', decided_at: ago(400) }),
      row({ item_id: priv, status: 'no_action', decided_at: ago(330) }),
    ]).select('id');
    expect(made.error).toBeNull();
    const ids = made.data!.map((r) => r.id as string);
    expect((await (await signedIn(reporter)).rpc('reports_daily')).error).not.toBeNull();
    expect((await supabaseAdmin.rpc('reports_daily')).error).toBeNull();
    const left = await supabaseAdmin.from('reports').select('id, status, gone_at').in('id', ids);
    expect(new Map(left.data!.map((r) => [r.id, r.status]))).toEqual(
      new Map([[ids[0], 'open'], [ids[1], 'open'], [ids[2], 'already_gone'], [ids[3], 'open'], [ids[5], 'no_action']]),
    );
    const goneAt = new Map(left.data!.map((r) => [r.id, r.gone_at]));
    expect(goneAt.get(ids[1])).not.toBeNull();
    expect(goneAt.get(ids[3])).toBeNull();
  });

  test('a letter: its receiver reports it, others do not, and the copy holds the sender\'s text only', async () => {
    const doc = await createTestDoc(author.user.id);
    const letter = await createTestLetter(author.user.id, doc.id);
    const open = await createTestLetter(author.user.id, doc.id, { mode: 'one-to-many' });
    const own = await createTestPoint(author.user.id);
    const other = await createTestPoint(reporter.user.id);
    try {
      const version = await getTestStoryVersionId(priv);
      await createTestStorySnapshot(letter.id, priv, version, {
        pointConfig: { points: [{ id: own.id, text: 'P1763 own point' }, { id: other.id, text: 'P1763 other point' }] },
      });
      await createTestDelivery(letter.id, { receiverProfileId: reporter.user.id });
      const c = await signedIn(reporter);
      expect((await send(c, letter.id, 'letter')).code).toBe('not_available'); // still a draft
      await sealTestLetter(letter.id);
      expect((await send(await signedIn(author), letter.id, 'letter')).code).toBe('not_available');
      expect((await send(c, letter.id, 'letter')).code).toBe('sent');
      const saved = await supabaseAdmin.from('reports').select('copy, reported_id').eq('item_id', letter.id).single();
      expect(saved.data!.reported_id).toBe(author.user.id);
      expect(saved.data!.copy).toBe('P1763 private\n\nP1763 own point');

      // Sent to many: any signed-in reader, and a letter with no story does not fail.
      expect((await send(c, open.id, 'letter')).code).toBe('not_available');
      await sealTestLetter(open.id);
      expect((await send(c, open.id, 'letter')).code).toBe('sent');

      // Delivered to one person: nobody else.
      await supabaseAdmin.from('letter_deliveries').delete().eq('letter_id', letter.id);
      expect((await send(c, letter.id, 'letter')).code).toBe('not_available');
    } finally {
      await deleteTestLetter(letter.id);
      await deleteTestLetter(open.id);
      await supabaseAdmin.from('clarity_docs').delete().eq('id', doc.id);
      await deleteTestPoint(own.id);
      await deleteTestPoint(other.id);
    }
  });
});
