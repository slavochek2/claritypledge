import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { type Rpc, runMessageAlerts } from './message-alerts-run.ts';
import type { AlertSendOutcome } from './message-alert-send.ts';

interface Opts {
  claimRaises?: boolean;
  beginSend?: boolean;
  items?: unknown[];
  toEmail?: string;
}

function setup(o: Opts = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = (fn, args = {}) => {
    calls.push({ fn, args });
    switch (fn) {
      case 'message_alerts_pass_start': return Promise.resolve({ data: [], error: null });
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
        return Promise.resolve({
          data: o.items ?? [{
            message_id: 'm1', conversation_id: 'c1', conversation_kind: 'group', conversation_title: 'G', event_title: null,
            dm_other_name: null, author_id: 'a1', author_name: 'Anna', trigger: 'direct', body: 'hi', forward_body: null,
            attachment_kind: null, is_voice: false, recipient_wrote_here: true,
          }],
          error: null,
        });
      default: return Promise.resolve({ data: null, error: null });
    }
  };
  let sends = 0;
  const run = (send: () => Promise<AlertSendOutcome>, isProd = true) =>
    runMessageAlerts({
      rpc,
      send: () => { sends++; return send(); },
      isProd,
      testRecipients: ['tester@example.com'],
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
  assertEquals(s.calls.find((c) => c.fn === 'message_alert_cancel')!.args.p_reason, 'nothing left to show');
});

Deno.test('stopped cancels', async () => {
  const s = setup();
  const r = await s.run(() => Promise.resolve({ outcome: 'stopped' }));
  assertEquals(r.cancelled, 1);
  assertEquals(s.calls.find((c) => c.fn === 'message_alert_cancel')!.args.p_reason, 'person stopped message emails');
});

Deno.test('throw finishes unknown', async () => {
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
