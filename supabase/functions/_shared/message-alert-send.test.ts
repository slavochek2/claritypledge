import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { mapSendResult } from './message-alert-send.ts';

const STOPPED = Symbol('stopped');
const UNKNOWN = Symbol('stop-unknown');
const map = (r: unknown) => mapSendResult(r, { stopped: STOPPED, stopUnknown: UNKNOWN });

Deno.test('null or undefined from the provider is unknown, never retried', () => {
  assertEquals(map(null), { outcome: 'unknown', error: 'provider did not confirm the send' });
  assertEquals(map(undefined), { outcome: 'unknown', error: 'provider did not confirm the send' });
});

Deno.test('stop sentinels and ids map as before', () => {
  assertEquals(map(STOPPED), { outcome: 'stopped' });
  assertEquals(map(UNKNOWN), { outcome: 'rejected', error: 'stop state unknown' });
  assertEquals(map('<id@mg>'), { outcome: 'sent', providerId: '<id@mg>' });
  assertEquals(map(42), { outcome: 'rejected', error: 'unexpected send result' });
});

// ── Through P1815's real sender, with the mail provider faked (no network) ──────────────────────
import { assert } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { FakeSupabase } from './fake-supabase.test-util.ts';
import type { SupabaseClient } from './email-helpers.ts';
import { sendCallRequestAlert, sendMessageAlert, sendMissedCallAlert } from './message-alert-send.ts';

Deno.env.set('MAILGUN_API_KEY', 'test-only-not-a-real-key');
Deno.env.set('MAILGUN_DOMAIN', 'mg.p1810.example.com');
Deno.env.set('APP_URL', 'https://app.p1810.example.com');
Deno.env.delete('MAILGUN_DOMAIN_NOTIFY');

const PERSON = '22222222-2222-4222-8222-222222222222';
const opts = { sanitizeOps: false, sanitizeResources: false };
const alert = (db: FakeSupabase) => ({
  supabase: db as unknown as SupabaseClient, profileId: PERSON, to: 'someone@fixture.claritypledge.com',
  subject: 'New message', html: '<html><body><p>x</p></body></html>', text: 'x', fromName: 'Clarity Chat', chatIds: ['c1'],
});

async function withProvider<T>(status: number, run: (forms: FormData[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const forms: FormData[] = [];
  globalThis.fetch = ((_i: string | URL | Request, init?: RequestInit) => {
    forms.push(init?.body as FormData);
    return Promise.resolve(new Response(status < 300 ? JSON.stringify({ id: '<a1@mg>' }) : 'boom', { status }));
  }) as typeof fetch;
  try { return await run(forms); } finally { globalThis.fetch = real; }
}

Deno.test({ name: 'real sender: an alert goes out once, from messages@, tagged, with the unsubscribe link', ...opts, fn: async () => {
  const db = new FakeSupabase({ tables: {} });
  await withProvider(200, async (forms) => {
    assertEquals(await sendMessageAlert(alert(db)), { outcome: 'sent', providerId: '<a1@mg>' });
    assertEquals(forms.length, 1);
    assertEquals(forms[0].get('o:tag'), 'message_alert');
    assert(String(forms[0].get('from')).startsWith('Clarity Chat <messages@'));
    assert(String(forms[0].get('html')).includes('Unsubscribe or choose emails'));
    assert(String(forms[0].get('h:List-Unsubscribe')).includes('/emails/stop?ticket='));
  });
} });

Deno.test({ name: 'real sender: a person who stopped message emails gets nothing', ...opts, fn: async () => {
  const db = new FakeSupabase({ tables: { email_kind_stops: [{ profile_id: PERSON, preference: 'messages' }] } });
  await withProvider(200, async (forms) => {
    assertEquals(await sendMessageAlert(alert(db)), { outcome: 'stopped' });
    assertEquals(forms.length, 0);
  });
} });

Deno.test({ name: 'real sender: a provider error is unknown, so it is never sent again', ...opts, fn: async () => {
  const db = new FakeSupabase({ tables: {} });
  await withProvider(500, async (forms) => {
    assertEquals((await sendMessageAlert(alert(db))).outcome, 'unknown');
    assertEquals(forms.length, 1);
  });
} });

import { EMAIL_STOP_UNKNOWN, EMAIL_STOPPED, SENT_NO_ID } from './email-helpers.ts';

Deno.test('the real P1815 answers map: accepted-without-id is sent, never retried', () => {
  const real = (r: unknown) => mapSendResult(r, { stopped: EMAIL_STOPPED, stopUnknown: EMAIL_STOP_UNKNOWN });
  assertEquals(real(SENT_NO_ID), { outcome: 'sent', providerId: SENT_NO_ID });
  assertEquals(real(EMAIL_STOPPED), { outcome: 'stopped' });
  assertEquals(real(EMAIL_STOP_UNKNOWN), { outcome: 'rejected', error: 'stop state unknown' });
});

Deno.test({ name: 'real sender: an unreadable stop sends nothing and is retried later', ...opts, fn: async () => {
  const db = new FakeSupabase({ tables: {} });
  db.failures['select:email_kind_stops'] = 'db hiccup';
  await withProvider(200, async (forms) => {
    assertEquals(await sendMessageAlert(alert(db)), { outcome: 'rejected', error: 'stop state unknown' });
    assertEquals(forms.length, 0);
  });
} });

Deno.test({ name: 'P1946: the two call emails have their own tags and the same unsubscribe link', ...opts, fn: async () => {
  const db = new FakeSupabase({ tables: {} });
  await withProvider(200, async (forms) => {
    assertEquals(await sendMissedCallAlert(alert(db)), { outcome: 'sent', providerId: '<a1@mg>' });
    assertEquals(forms[0].get('o:tag'), 'missed_call');
    assertEquals(await sendCallRequestAlert(alert(db)), { outcome: 'sent', providerId: '<a1@mg>' });
    assertEquals(forms[1].get('o:tag'), 'call_request');
    assert(String(forms[0].get('html')).includes('Unsubscribe or choose emails'));
  });
} });
