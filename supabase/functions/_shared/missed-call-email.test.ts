import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { AlertItem } from './message-alert-email.ts';
import { buildMissedCallEmail, type MissedCall } from './missed-call-email.ts';

const call = (o: Partial<MissedCall> = {}): MissedCall => ({
  call_id: 'k1', conversation_id: 'c1', caller_id: 'a1', caller_name: 'Anna Smith', started_at: '2026-12-29T14:05:30Z', ...o,
});
const item = (o: Partial<AlertItem> = {}): AlertItem => ({
  conversation_id: 'c1', conversation_kind: 'dm', conversation_title: null, event_title: null, dm_other_name: 'Anna Smith',
  author_id: 'a1', author_name: 'Anna Smith', trigger: 'direct', body: 'are you free?', forward_body: null, attachment_kind: null,
  is_voice: false, recipient_wrote_here: true, ...o,
});
const build = (calls: MissedCall[], items: AlertItem[] = []) => buildMissedCallEmail({
  envelope: { to_name: 'Bob Builder', is_first: false, is_paused_notice: false }, calls, items, linkBase: 'https://claritypledge.com',
});

Deno.test('one call: who, when, and a link to the chat', () => {
  const e = build([call()]);
  assertEquals(e.subject, 'Anna Smith tried to call you');
  assertEquals(e.fromName, '"Anna Smith (ClarityPledge)"');
  assertStringIncludes(e.text, 'Hi Bob,');
  assertStringIncludes(e.text, 'Anna Smith tried to call you at 14:05 UTC on 29 December');
  assertStringIncludes(e.html, 'href="https://claritypledge.com/chats/c/c1"');
  assertEquals(e.chatIds, ['c1']);
  assert(!/rang|ring/i.test(e.text), 'it must not claim a device rang');
});

Deno.test('two calls are one email that says so', () => {
  assertStringIncludes(
    build([call({ started_at: '2026-12-29T14:01:00Z' }), call({ call_id: 'k2' })]).text,
    'Anna Smith tried to call you 2 times, last at 14:05 UTC on 29 December',
  );
});

Deno.test('unread messages go along, with links made inert; the words of a first contact are left out', () => {
  assertStringIncludes(build([call()], [item({ body: 'see https://evil.example.com' })]).text, 'Anna Smith: see evil[.]example[.]com');
  const stranger = item({ recipient_wrote_here: false });
  const first = build([call()], [stranger, stranger]).text;
  assertEquals(first.split('Anna Smith sent you a first message.').length, 2, 'said once');
  assert(!first.includes('are you free?'));
});

Deno.test('a name posing as the product is in neither the subject, the sender nor the text', () => {
  const e = build([call({ caller_name: 'ClarityPledge Support' })], [item({ author_name: 'ClarityPledge Support' })]);
  assertEquals(e.subject, 'A member tried to call you');
  assertEquals(e.fromName, 'ClarityPledge');
  assert(!e.text.includes('Support') && !e.html.includes('Support'));
});

Deno.test('a name cannot inject a header or a link', () => {
  const e = build([call({ caller_name: 'Eve\r\nBcc: x@evil.example.com" <a>' })]);
  assert(!/[\r\n<>]/.test(e.subject) && !/[\r\n<>]/.test(e.fromName));
  assert(!e.subject.includes('evil.example.com'));
});
