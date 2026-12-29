import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { type Rpc, runMessageAlerts } from './message-alerts-run.ts';
import type { AlertSendOutcome } from './message-alert-send.ts';
import { hashTicket } from './event-links.ts';

interface Opts {
  claimRaises?: boolean;
  beginSend?: boolean;
  items?: unknown[];
  toEmail?: string;
  finishNull?: boolean;
  itemsRaise?: boolean;
  passStart?: unknown[];
  /** P1946: a missed-call email is claimed, with these calls still to tell about. */
  missed?: unknown[];
  missedRaise?: boolean;
  /** P1946: an email about a call request is claimed; the request it still has to tell about, or null. */
  request?: string | null;
  /** P1946: what filing that email's sign-in ticket answers; an Error is a database error. */
  ticket?: boolean | Error;
}

function setup(o: Opts = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = (fn, args = {}) => {
    calls.push({ fn, args });
    switch (fn) {
      case 'message_alerts_pass_start': return Promise.resolve({ data: o.passStart ?? [], error: null });
      case 'message_alerts_due': return Promise.resolve({ data: [{ profile_id: 'p1', personal: false, oldest: 'x' }], error: null });
      case 'message_alert_claim_missed_calls':
        if (o.missedRaise) return Promise.resolve({ data: null, error: { message: 'no total' } });
        return Promise.resolve({ data: o.missed ? [{ email_id: 'mc1', call_count: o.missed.length, item_count: 0 }] : [], error: null });
      case 'message_alert_claim_requests':
        return Promise.resolve({ data: o.request !== undefined ? [{ email_id: 'rq1', item_count: 1 }] : [], error: null });
      case 'message_alert_request_live': return Promise.resolve({ data: o.request ? [{ message_id: o.request }] : [], error: null });
      case 'chat_call_request_link_add':
        return Promise.resolve(o.ticket instanceof Error ? { data: null, error: { message: o.ticket.message } } : { data: o.ticket ?? true, error: null });
      case 'message_alert_missed_calls_live': return Promise.resolve({ data: o.missed ?? [], error: null });
      case 'message_alert_claim':
        if (o.claimRaises) return Promise.resolve({ data: null, error: { message: 'cap unknown' } });
        return Promise.resolve({ data: [{ email_id: 'e1', cadence: 'normal', item_count: 1 }], error: null });
      case 'message_alert_email_envelope':
        return Promise.resolve({
          data: [{ email_id: 'e1', to_email: o.toEmail ?? 'Tester@Example.com', to_name: 'Bob', cadence: { mc1: 'missed_call', rq1: 'call_request' }[String(args.p_email)] ?? 'normal', is_first: false, is_paused_notice: false, profile_id: 'p1' }],
          error: null,
        });
      case 'message_alert_begin_send': return Promise.resolve({ data: o.beginSend ?? true, error: null });
      case 'message_alert_email_items_live':
        if (o.itemsRaise) return Promise.resolve({ data: null, error: { message: 'boom' } });
        return Promise.resolve({
          data: o.items ?? [{
            message_id: 'm1', conversation_id: 'c1', conversation_kind: 'group', conversation_title: 'G', event_title: null,
            dm_other_name: null, author_id: 'a1', author_name: 'Anna', trigger: 'direct', body: 'hi', forward_body: null,
            attachment_kind: null, is_voice: false, recipient_wrote_here: true,
          }],
          error: null,
        });
      case 'message_alert_finish': {
        if (o.finishNull) return Promise.resolve({ data: null, error: null });
        const answers: Record<string, string> = { sent: 'sent', rejected: 'retry', unknown: 'unknown', not_sent: 'cancelled' };
        return Promise.resolve({ data: answers[String(args.p_outcome)] ?? null, error: null });
      }
      default: return Promise.resolve({ data: null, error: null });
    }
  };
  let sends = 0;
  const missedSends: Array<{ subject: string; text: string; chatIds: string[] }> = [];
  const requestSends: Array<{ subject: string; text: string; chatIds: string[] }> = [];
  const run = (send: () => Promise<AlertSendOutcome>, isProd = true, testRecipients: string[] = ['tester@example.com']) =>
    runMessageAlerts({
      rpc,
      send: () => { sends++; return send(); },
      sendMissedCall: (i) => { missedSends.push(i); return send(); },
      sendCallRequest: (i) => { requestSends.push(i); return send(); },
      isProd,
      testRecipients,
      now: new Date('2026-12-09T10:00:00Z'),
      linkBase: 'https://claritypledge.com',
      log: () => {},
    });
  return { calls, run, sends: () => sends, missedSends, requestSends };
}

const fns = (c: Array<{ fn: string }>) => c.map((x) => x.fn);

Deno.test('happy path sends once and finishes sent', async () => {
  const s = setup();
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'mg1' }));
  assertEquals(s.sends(), 1);
  assertEquals(r.sent, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'sent');
  assertEquals(fin.args.p_provider_id, 'mg1');
});

Deno.test('claim that raises sends nothing', async () => {
  const s = setup({ claimRaises: true });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }));
  assertEquals(s.sends(), 0);
  assertEquals(r.errors, 1);
  assertEquals(r.claimed, 0);
});

Deno.test('non-prod non-allowlisted is cancelled, never sent', async () => {
  const s = setup({ toEmail: 'stranger@example.com' });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false);
  assertEquals(s.sends(), 0);
  assertEquals(r.cancelled, 1);
  const c = s.calls.find((x) => x.fn === 'message_alert_cancel')!;
  assertEquals(c.args.p_reason, 'non-production: recipient not on the test allowlist');
  assertEquals(fns(s.calls).includes('message_alert_begin_send'), false);
});

Deno.test('non-prod allowlisted address is sent (case-insensitive)', async () => {
  const s = setup();
  await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false);
  assertEquals(s.sends(), 1);
});

Deno.test('prod ignores the allowlist', async () => {
  const s = setup({ toEmail: 'stranger@example.com' });
  await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), true);
  assertEquals(s.sends(), 1);
});

Deno.test('begin_send false never sends', async () => {
  const s = setup({ beginSend: false });
  await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }));
  assertEquals(s.sends(), 0);
  assertEquals(fns(s.calls).includes('message_alert_finish'), false);
});

Deno.test('no live items cancels without sending', async () => {
  const s = setup({ items: [] });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }));
  assertEquals(s.sends(), 0);
  assertEquals(r.cancelled, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'not_sent');
  assertEquals(fin.args.p_error, 'nothing left to show');
  assertEquals(fns(s.calls).includes('message_alert_cancel'), false);
});

Deno.test('stopped finishes not_sent', async () => {
  const s = setup();
  const r = await s.run(() => Promise.resolve({ outcome: 'stopped' }));
  assertEquals(r.cancelled, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'not_sent');
  assertEquals(fin.args.p_error, 'person stopped message emails');
  assertEquals(fns(s.calls).includes('message_alert_cancel'), false);
});

Deno.test('a finish that returns null is an error, not a sent', async () => {
  const s = setup({ finishNull: true });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'mg1' }));
  assertEquals(r.sent, 0);
  assertEquals(r.errors, 1);
});

Deno.test('items_live failing after begin_send releases the email as not_sent', async () => {
  const s = setup({ itemsRaise: true });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }));
  assertEquals(s.sends(), 0);
  assertEquals(r.errors, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'not_sent');
  assertEquals(fin.args.p_error, 'failed before hand-over');
});

Deno.test('due call carries the allowlist off prod and null on prod', async () => {
  const dev = setup();
  await dev.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false);
  assertEquals(dev.calls.find((c) => c.fn === 'message_alerts_due')!.args.p_only_emails, ['tester@example.com']);
  const prod = setup();
  await prod.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), true);
  assertEquals(prod.calls.find((c) => c.fn === 'message_alerts_due')!.args.p_only_emails, null);
});

Deno.test('non-prod with an empty allowlist never asks for due work and claims nothing', async () => {
  const s = setup();
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false, []);
  assertEquals(fns(s.calls).includes('message_alerts_due'), false);
  assertEquals(fns(s.calls).includes('message_alert_claim'), false);
  assertEquals(r.claimed, 0);
  assertEquals(s.sends(), 0);
  assertEquals(fns(s.calls).includes('message_alerts_pass_start'), true);
});

Deno.test('non-prod with an empty allowlist cancels an older claim offered again, never sends it', async () => {
  const s = setup({ passStart: [{ email_id: 'e1' }] });
  const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false, []);
  assertEquals(s.calls.filter((c) => c.fn === 'message_alert_cancel').length, 1);
  assertEquals(fns(s.calls).includes('message_alert_begin_send'), false);
  assertEquals(s.sends(), 0);
  assertEquals(r.cancelled, 1);
});

Deno.test('non-prod with an allowlist still asks for due work with p_only_emails', async () => {
  const s = setup();
  await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'x' }), false, ['tester@example.com']);
  assertEquals(s.calls.find((c) => c.fn === 'message_alerts_due')!.args.p_only_emails, ['tester@example.com']);
});

Deno.test('throw finishes unknown',async () => {
  const s = setup();
  const r = await s.run(() => Promise.reject(new Error('timeout')));
  assertEquals(r.unknown, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'unknown');
});

Deno.test('rejected finishes rejected with the error', async () => {
  const s = setup();
  const r = await s.run(() => Promise.resolve({ outcome: 'rejected', error: 'provider refused' }));
  assertEquals(r.rejected, 1);
  const fin = s.calls.find((c) => c.fn === 'message_alert_finish')!;
  assertEquals(fin.args.p_outcome, 'rejected');
  assertEquals(fin.args.p_error, 'provider refused');
});

Deno.test('P1809: a recipient with no email address is cancelled, never sent, never addressed as "null"', async () => {
  for (const isProd of [true, false]) {
    const s = setup({ toEmail: '' });
    const r = await s.run(() => Promise.resolve({ outcome: 'sent', providerId: 'mg1' }), isProd);
    assertEquals(s.sends(), 0);
    assertEquals(r.sent, 0);
    const cancel = s.calls.find((c) => c.fn === 'message_alert_cancel')!;
    assertEquals(cancel.args.p_reason, 'recipient has no email address');
    assertEquals(fns(s.calls).includes('message_alert_begin_send'), false);
  }
});

// ── P1946: missed calls ─────────────────────────────────────────────────────────────────────────
const CALL = { call_id: 'k1', conversation_id: 'c9', caller_id: 'a9', caller_name: 'Anna Smith', started_at: '2026-12-09T09:52:00Z' };
const sent = () => Promise.resolve({ outcome: 'sent', providerId: 'mg1' } as AlertSendOutcome);

Deno.test('P1946: a missed call is claimed before the normal alerts and sent as its own kind', async () => {
  const s = setup({ missed: [CALL] });
  const r = await s.run(sent);
  const order = fns(s.calls);
  assertEquals(order.indexOf('message_alert_claim_missed_calls') < order.indexOf('message_alerts_due'), true);
  assertEquals(s.missedSends.length, 1);
  assertEquals(s.missedSends[0].subject, 'Anna Smith tried to call you');
  assertEquals(s.missedSends[0].chatIds, ['c9']);
  assertEquals([s.sends(), r.claimed, r.sent], [1, 2, 2]);
});

Deno.test('P1946: with no unread message it is still sent; with no call left it is not', async () => {
  const a = setup({ missed: [CALL], items: [] });
  await a.run(sent);
  assertEquals(a.missedSends.length, 1);
  // one clock for the whole pass: a call at the edge of its hour is not begun and then found empty
  const at = (fn: string) => a.calls.find((c) => c.fn === fn)!.args.p_now;
  assertEquals(at('message_alert_missed_calls_live'), at('message_alert_begin_send'));
  const b = setup({ missed: [], passStart: [{ email_id: 'mc1' }] });
  await b.run(sent);
  assertEquals(b.missedSends.length, 0);
  const fin = b.calls.find((c) => c.fn === 'message_alert_finish' && c.args.p_email === 'mc1')!;
  assertEquals(fin.args.p_outcome, 'not_sent');
});

Deno.test('P1946: when deciding missed calls fails, normal alerts still go out and the error is counted', async () => {
  const s = setup({ missedRaise: true });
  const r = await s.run(sent);
  assertEquals([s.sends(), s.missedSends.length, r.errors], [1, 0, 1]);
});

Deno.test('P1946: off production only listed people are looked at; an empty list looks at nobody', async () => {
  const s = setup({ missed: [CALL] });
  await s.run(sent, false);
  assertEquals(s.calls.find((c) => c.fn === 'message_alert_claim_missed_calls')!.args.p_only_emails, ['tester@example.com']);
  const none = setup({ missed: [CALL] });
  await none.run(sent, false, []);
  assertEquals(fns(none.calls).includes('message_alert_claim_missed_calls'), false);
  assertEquals(none.missedSends.length, 0);
  const prod = setup({ missed: [CALL] });
  await prod.run(sent, true, []);
  assertEquals(prod.calls.find((c) => c.fn === 'message_alert_claim_missed_calls')!.args.p_only_emails, null);
});

const REQUEST = {
  message_id: 'm7', conversation_id: 'c7', conversation_kind: 'dm', conversation_title: null, event_title: null, dm_other_name: 'Anna Smith',
  author_id: 'a7', author_name: 'Anna Smith', trigger: 'direct', body: 'Can you call me? Suggested topic: tonight', forward_body: null,
  attachment_kind: null, is_voice: false, recipient_wrote_here: true,
};

Deno.test('P1946: a call request is claimed after the missed calls, before the normal alerts, and sent as its own kind', async () => {
  const s = setup({ request: 'm7', items: [REQUEST] });
  await s.run(sent);
  const order = ['message_alert_claim_missed_calls', 'message_alert_claim_requests', 'message_alerts_due'].map((f) => fns(s.calls).indexOf(f));
  assertEquals(order, [...order].sort((a, b) => a - b));
  assertEquals(order.includes(-1), false);
  assertEquals(s.requestSends.map((x) => [x.subject, x.chatIds]), [['Anna Smith asked you to call back: tonight', ['c7']]]);
  assertEquals(s.missedSends.length, 0);
});

Deno.test('P1946: the request email carries a ticket whose hash was filed for it while it was being sent', async () => {
  const s = setup({ request: 'm7', items: [REQUEST] });
  await s.run(sent);
  const ticket = /auth\/call-link\?ticket=([\w-]{43})(?![\w-])/.exec(s.requestSends[0].text)![1];
  const filed = s.calls.filter((c) => c.fn === 'chat_call_request_link_add');
  assertEquals(filed.map((c) => c.args), [{ p_email: 'rq1', p_token_hash: await hashTicket(ticket), p_to: 'Tester@Example.com' }]);
  assertEquals(JSON.stringify(s.calls).includes(ticket), false); // the ticket itself exists in the email alone
  const order = ['message_alert_begin_send', 'chat_call_request_link_add', 'message_alert_finish'];
  assertEquals(fns(s.calls.filter((c) => c.args.p_email === 'rq1' && order.includes(c.fn))), order);
});

Deno.test('P1946: when the ticket cannot be filed the email still goes out, with the plain link', async () => {
  for (const ticket of [false, new Error('no such function')]) {
    const s = setup({ request: 'm7', items: [REQUEST], ticket });
    const r = await s.run(sent);
    assertEquals([s.requestSends.length, r.errors], [1, 0]);
    assertEquals(s.requestSends[0].text.includes('https://claritypledge.com/chats/c/c7/call'), true);
    assertEquals(s.requestSends[0].text.includes('ticket'), false);
  }
});

Deno.test('P1946: a request that was read, or went out in a missed-call email, sends nothing of its own', async () => {
  for (const s of [setup({ request: null, items: [REQUEST] }), setup({ request: 'm7', items: [] })]) {
    await s.run(sent);
    assertEquals(s.requestSends.length, 0);
    assertEquals(s.calls.find((c) => c.fn === 'message_alert_finish' && c.args.p_email === 'rq1')!.args.p_outcome, 'not_sent');
  }
});

Deno.test('P1946: when deciding missed calls fails, the requests still go out', async () => {
  const s = setup({ missedRaise: true, request: 'm7', items: [REQUEST] });
  const r = await s.run(sent);
  assertEquals([s.requestSends.length, r.errors], [1, 1]);
});
