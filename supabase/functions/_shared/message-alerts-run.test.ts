import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { type Rpc, runMessageAlerts } from './message-alerts-run.ts';
import type { AlertSendOutcome } from './message-alert-send.ts';

interface Opts {
  claimRaises?: boolean;
  beginSend?: boolean;
  items?: unknown[];
  toEmail?: string;
  finishNull?: boolean;
  itemsRaise?: boolean;
  passStart?: unknown[];
}

function setup(o: Opts = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = (fn, args = {}) => {
    calls.push({ fn, args });
    switch (fn) {
      case 'message_alerts_pass_start': return Promise.resolve({ data: o.passStart ?? [], error: null });
      case 'message_alerts_due': return Promise.resolve({ data: [{ profile_id: 'p1', personal: false, oldest: 'x' }], error: null });
      case 'message_alert_claim':
        if (o.claimRaises) return Promise.resolve({ data: null, error: { message: 'cap unknown' } });
        return Promise.resolve({ data: [{ email_id: 'e1', cadence: 'normal', item_count: 1 }], error: null });
      case 'message_alert_email_envelope':
        return Promise.resolve({
          data: [{ email_id: 'e1', to_email: o.toEmail ?? 'Tester@Example.com', to_name: 'Bob', cadence: 'normal', is_first: false, is_paused_notice: false, profile_id: 'p1' }],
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
  const run = (send: () => Promise<AlertSendOutcome>, isProd = true, testRecipients: string[] = ['tester@example.com']) =>
    runMessageAlerts({
      rpc,
      send: () => { sends++; return send(); },
      isProd,
      testRecipients,
      now: new Date('2026-12-09T10:00:00Z'),
      linkBase: 'https://claritypledge.com',
      log: () => {},
    });
  return { calls, run, sends: () => sends };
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
