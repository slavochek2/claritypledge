import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import type { AlertItem } from './message-alert-email.ts';
import { buildCallRequestEmail } from './call-request-email.ts';

const item = (o: Partial<AlertItem> = {}): AlertItem => ({
  conversation_id: 'c1', conversation_kind: 'dm', conversation_title: null, event_title: null, dm_other_name: 'Anna Smith',
  author_id: 'a1', author_name: 'Anna Smith', trigger: 'direct', body: 'Can you call me? Suggested topic: the exercise', forward_body: null,
  attachment_kind: null, is_voice: false, recipient_wrote_here: true, ...o,
});
const build = (request: AlertItem, others: AlertItem[] = [], ticket: string | null = null) => buildCallRequestEmail({
  envelope: { to_name: 'Bob Builder', is_first: false, is_paused_notice: false }, request, items: [...others, request], linkBase: 'https://claritypledge.com', ticket,
});

Deno.test('who asks, the topic, and one button to the page that calls them', () => {
  const e = build(item());
  assertEquals(e.subject, 'Anna Smith asked you to call back: the exercise');
  assertEquals(e.fromName, '"Anna Smith (ClarityPledge)"');
  assertStringIncludes(e.text, 'Hi Bob,');
  assertStringIncludes(e.text, 'Anna Smith invites you to call them back\nSuggested topic: the exercise');
  assertStringIncludes(e.html, 'href="https://claritypledge.com/chats/c/c1/call"');
  assertEquals(e.html.split('/chats/c/').length, 2);
  assertStringIncludes(e.text, 'Call Anna: https://claritypledge.com/chats/c/c1/call');
  assert(!e.text.includes('Can you call me?'));
  assertEquals(e.chatIds, ['c1']);
});

Deno.test('with a ticket the one button goes through the sign-in page, and the email says not to forward it', () => {
  const e = build(item(), [], 'tick_et-1');
  assertStringIncludes(e.html, 'href="https://claritypledge.com/auth/call-link?ticket=tick_et-1"');
  assertStringIncludes(e.text, 'Call Anna: https://claritypledge.com/auth/call-link?ticket=tick_et-1');
  assert(!e.html.includes('/chats/c/') && !e.subject.includes('tick_et'));
  const warning = 'The button signs you in, so please don';
  assert(e.text.includes(warning) && e.html.includes(warning) && !build(item()).text.includes(warning));
});

Deno.test('a topic of 200 characters arrives whole', () => {
  const topic = `${'a'.repeat(190)} not Mon.`;
  const e = build(item({ body: `Can you call me? Suggested topic: ${topic}` }));
  assertStringIncludes(e.text, `Suggested topic: ${topic}\n`);
  assertEquals(e.subject, `Anna Smith asked you to call back: ${'a'.repeat(60)}…`);
});

Deno.test('without a topic there is no topic line', () => {
  const e = build(item({ body: 'Can you call me?' }));
  assert(!e.text.includes('Suggested topic') && !e.html.includes('Suggested topic'));
  assertEquals(e.subject, 'Anna Smith asked you to call back');
});

Deno.test('the chat\'s other unread messages go along; the request is not listed twice', () => {
  const t = build(item(), [item({ body: 'hello there' })]).text;
  assertStringIncludes(t, 'Also unread:\nAnna Smith: hello there');
  assert(!build(item()).text.includes('Also unread'));
  assertEquals(t.split('the exercise').length, 2);
});

Deno.test('markup in a topic, a message or a link is text, not HTML', () => {
  const { html } = build(item({ body: 'Can you call me? Suggested topic: <img src=x onerror=a>' }), [item({ body: '<b>bold</b>' })]);
  assert(!/<img|<b>/.test(html));
  assertStringIncludes(html, '&lt;img src=x onerror=a&gt;');
});

Deno.test('the topic of a person the reader never wrote to is left out, and a link in one is made inert', () => {
  const mail = build(item({ recipient_wrote_here: false }), [item({ body: 'hello there', recipient_wrote_here: false })]);
  const first = mail.subject + mail.html + mail.text;
  assert(!first.includes('the exercise') && !first.includes('Suggested topic') && !first.includes('hello') && !first.includes('first message'));
  const hint = 'They suggested a topic. Open the page to see it.';
  assert(mail.html.includes(hint) && mail.text.includes(hint) && !build(item()).text.includes(hint));
  assert(!build(item({ recipient_wrote_here: false, body: 'Can you call me?' })).text.includes(hint)); // nothing to see
  const linked = build(item({ body: 'Can you call me? Suggested topic: https://evil.example.com' }));
  assert(!(linked.subject + linked.html + linked.text).includes('evil.example.com'));
});

Deno.test('a name posing as the product, or carrying a header, reaches neither the subject nor the sender', () => {
  const posing = build(item({ author_name: 'ClarityPledge Support' }));
  assertEquals([posing.subject, posing.fromName], ['A member asked you to call back: the exercise', 'ClarityPledge']);
  assertStringIncludes(posing.text, 'Call back: https://');
  assert(!posing.text.includes('Support') && !posing.html.includes('Support'));
  const eve = build(item({ author_name: 'Eve\r\nBcc: x@evil.example.com" <a>' }));
  assert(!/[\r\n<>]/.test(eve.subject) && !/[\r\n<>]/.test(eve.fromName) && !eve.subject.includes('evil.example.com'));
});
