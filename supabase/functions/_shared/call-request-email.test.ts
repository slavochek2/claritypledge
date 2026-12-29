import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { AlertItem } from './message-alert-email.ts';
import { buildCallRequestEmail } from './call-request-email.ts';

const item = (o: Partial<AlertItem> = {}): AlertItem => ({
  conversation_id: 'c1', conversation_kind: 'dm', conversation_title: null, event_title: null, dm_other_name: 'Anna Smith',
  author_id: 'a1', author_name: 'Anna Smith', trigger: 'direct', body: 'Can you call me? Suggested topic: the exercise', forward_body: null,
  attachment_kind: null, is_voice: false, recipient_wrote_here: true, ...o,
});
const build = (request: AlertItem, others: AlertItem[] = []) => buildCallRequestEmail({
  envelope: { to_name: 'Bob Builder', is_first: false, is_paused_notice: false }, request, items: [...others, request], linkBase: 'https://claritypledge.com',
});

Deno.test('who asks, the topic, and one link to the chat', () => {
  const e = build(item());
  assertEquals(e.subject, 'Anna Smith invites you to call them back');
  assertEquals(e.fromName, '"Anna Smith (ClarityPledge)"');
  assertStringIncludes(e.text, 'Hi Bob,');
  assertStringIncludes(e.text, 'Anna Smith invites you to call them back.\nSuggested topic: the exercise');
  assertStringIncludes(e.html, 'href="https://claritypledge.com/chats/c/c1"');
  assert(!e.text.includes('Can you call me?'));
  assertEquals(e.chatIds, ['c1']);
});

Deno.test('a topic of 200 characters arrives whole', () => {
  const topic = `${'a'.repeat(190)} not Mon.`;
  assertStringIncludes(build(item({ body: `Can you call me? Suggested topic: ${topic}` })).text, `Suggested topic: ${topic}\n`);
});

Deno.test('without a topic there is no topic line', () => {
  assert(!build(item({ body: 'Can you call me?' })).text.includes('Suggested topic'));
});

Deno.test('the chat\'s other unread messages go along; the request is not listed twice', () => {
  const t = build(item(), [item({ body: 'hello there' })]).text;
  assertStringIncludes(t, 'Anna Smith: hello there');
  assertEquals(t.split('the exercise').length, 2);
});

Deno.test('the topic of a person the reader never wrote to is left out, and a link in one is made inert', () => {
  const first = build(item({ recipient_wrote_here: false }), [item({ body: 'hello there', recipient_wrote_here: false })]).text;
  assert(!first.includes('the exercise') && !first.includes('Suggested topic') && !first.includes('hello') && !first.includes('first message'));
  const linked = build(item({ body: 'Can you call me? Suggested topic: https://evil.example.com' }));
  assert(!linked.html.includes('evil.example.com') && !linked.text.includes('evil.example.com'));
});

Deno.test('a name posing as the product, or carrying a header, reaches neither the subject nor the sender', () => {
  const posing = build(item({ author_name: 'ClarityPledge Support' }));
  assertEquals([posing.subject, posing.fromName], ['A member invites you to call them back', 'ClarityPledge']);
  assert(!posing.text.includes('Support') && !posing.html.includes('Support'));
  const eve = build(item({ author_name: 'Eve\r\nBcc: x@evil.example.com" <a>' }));
  assert(!/[\r\n<>]/.test(eve.subject) && !/[\r\n<>]/.test(eve.fromName) && !eve.subject.includes('evil.example.com'));
});
