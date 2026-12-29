/**
 * @file 20261228172710_p1946_request_a_call.spec.ts
 * @description P1946 through the real API against TEST: what one rolled-back transaction cannot show.
 *   - two requests at the same moment create one, and a retry with the same key returns it;
 *   - no client can put the mark on a message: an ordinary send of the same words, a forward, a quote, a direct write;
 *   - the missed-call functions and the ledger are closed to signed-in people;
 *   - two ticks at the same moment claim one email. That one turns the product-wide switch on, so it runs only with
 *     P1946_SWITCH=1, on a private TEST lane; it turns the switch off again.
 * Every rule with a clock is in scripts/test-p1946-request-a-call.sql.
 *
 * Run: npx playwright test --project=integration e2e/integration/20261228172710_p1946_request_a_call.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from '../helpers/test-organization';
import { purgeChatFor, signIn, type SignedIn } from '../helpers/test-chat';

test.describe.serial('P1946 request a call', () => {
  let a: TestUser;
  let b: TestUser;
  let sa: SignedIn;
  let sb: SignedIn;
  let conv = '';
  let request = '';
  let org: TestOrganization | undefined;

  test.beforeAll(async () => {
    a = await createTestUser({ name: 'Request Asker' });
    b = await createTestUser({ name: 'Request Asked' });
    org = await createTestOrganization({ name: 'P1946 people who may write to each other' });
    await createTestMembership(org.id, a.user.id);
    await createTestMembership(org.id, b.user.id);
    sa = await signIn(a);
    sb = await signIn(b);
    const { data, error } = await sa.client.rpc('start_dm', { p_other: b.user.id });
    expect(error).toBeNull();
    conv = data as string;
  });

  test.afterAll(async () => {
    const ids = [a, b].filter(Boolean).map((u) => u.user.id);
    if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor(ids, conv ? [conv] : []);
    if (org) await deleteTestOrganization(org.id);
    if (ids.length) await deleteTestUsers(ids);
  });

  const marked = async () => {
    const { data, error } = await supabaseAdmin.from('chat_messages').select('id, body').eq('conversation_id', conv).eq('call_request', true);
    expect(error).toBeNull();
    return data as { id: string; body: string }[];
  };

  test('six requests at the same moment create one', async () => {
    const tries = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      sa.client.rpc('request_chat_call', { p_conversation: conv, p_line: `try ${i}`, p_client_id: randomUUID() })));
    expect(tries.filter((t) => t.error === null)).toHaveLength(1);
    for (const t of tries.filter((x) => x.error)) expect(t.error!.message).toBe('chat: call already requested');
    const rows = await marked();
    expect(rows).toHaveLength(1);
    request = rows[0]!.id;
    const { count } = await supabaseAdmin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conv);
    expect(count).toBe(1);
  });

  test('the same key at the same moment returns one request to every caller', async () => {
    const key = randomUUID();
    const tries = await Promise.all([0, 1, 2].map(() =>
      sb.client.rpc('request_chat_call', { p_conversation: conv, p_line: 'mine', p_client_id: key })));
    for (const t of tries) expect(t.error).toBeNull();
    expect(new Set(tries.map((t) => (t.data as { id: string }).id)).size).toBe(1);
    expect(await marked()).toHaveLength(2); // one of each person
  });

  test('a send, a quote, a forward and a direct write never carry the mark', async () => {
    const words = 'Can you call me? Suggested topic: tonight';
    const plain = await sa.client.rpc('send_chat_message', { p_conversation: conv, p_body: words });
    expect(plain.error).toBeNull();
    const quote = await sb.client.rpc('send_chat_message', { p_conversation: conv, p_body: words, p_reply_to: request });
    expect(quote.error).toBeNull();
    const forward = await sb.client.rpc('forward_chat_message', { p_source: request, p_target_conversation: conv });
    expect(forward.error).toBeNull();
    const edited = await sa.client.rpc('edit_chat_message', { p_message: (plain.data as { id: string }).id, p_body: `${words}!` });
    expect(edited.error).toBeNull();
    const insert = await sa.client.from('chat_messages').insert({ conversation_id: conv, author_id: a.user.id, body: words, call_request: true });
    expect(insert.error).not.toBeNull();
    const update = await sa.client.from('chat_messages').update({ call_request: true }).eq('id', (plain.data as { id: string }).id).select('id');
    expect(update.error !== null || update.data?.length === 0).toBe(true);
    expect((await marked()).length).toBe(2);
  });

  test('the missed-call functions and ledger are closed to signed-in people', async () => {
    for (const [name, args] of [
      ['message_alert_claim_missed_calls', { p_now: new Date().toISOString(), p_only_emails: null }],
      ['message_alert_claim_requests', { p_now: new Date().toISOString(), p_only_emails: null }],
      ['message_alert_request_live', { p_email: randomUUID() }],
      ['message_alerts_set_missed_calls', { p_enabled: true }],
    ] as const) {
      const { error } = await sa.client.rpc(name, args);
      expect(error, name).not.toBeNull();
    }
    const read = await sa.client.from('message_alert_calls').select('call_id').limit(1);
    expect(read.error).not.toBeNull();
  });

  test('two ticks at the same moment claim one email', async () => {
    test.skip(process.env.P1946_SWITCH !== '1', 'turns a product-wide switch on: private TEST lane only');
    const on = await supabaseAdmin.rpc('message_alerts_set_missed_calls', { p_enabled: true });
    expect(on.error).toBeNull();
    try {
      const ended = Date.now() + 60_000; // after the switch went on; the tick's clock is ten minutes later
      const call = await supabaseAdmin.from('chat_calls').insert({
        conversation_id: conv, started_by: b.user.id,
        started_at: new Date(ended - 45_000).toISOString(), ends_at: new Date(ended + 3_600_000).toISOString(),
        ring_until: new Date(ended).toISOString(), ended_at: new Date(ended).toISOString(), end_reason: 'missed',
      }).select('id').single();
      expect(call.error).toBeNull();
      const tick = () => supabaseAdmin.rpc('message_alert_claim_missed_calls', { p_now: new Date(ended + 600_000).toISOString(), p_only_emails: [a.email] });
      const ticks = await Promise.all([tick(), tick(), tick()]);
      for (const t of ticks) expect(t.error).toBeNull();
      expect(ticks.flatMap((t) => t.data as unknown[])).toHaveLength(1);
      const mails = await supabaseAdmin.from('message_alert_emails').select('id').eq('profile_id', a.user.id).eq('cadence', 'missed_call');
      expect(mails.error).toBeNull();
      expect(mails.data).toHaveLength(1);
    } finally {
      const off = await supabaseAdmin.rpc('message_alerts_set_missed_calls', { p_enabled: false });
      expect(off.error).toBeNull();
    }
  });
});
