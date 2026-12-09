import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  type AlertEnvelope,
  type AlertItem,
  buildMessageAlertEmail,
  defangLinks,
  sanitiseDisplayName,
} from './message-alert-email.ts';

const BASE = 'https://claritypledge.com';
const env = (o: Partial<AlertEnvelope> = {}): AlertEnvelope => ({
  to_name: 'Bob Builder',
  is_first: false,
  is_paused_notice: false,
  ...o,
});
const item = (o: Partial<AlertItem> = {}): AlertItem => ({
  conversation_id: 'c1',
  conversation_kind: 'group',
  conversation_title: 'Book club',
  event_title: null,
  dm_other_name: null,
  author_id: 'a1',
  author_name: 'Anna Smith',
  trigger: 'direct',
  body: 'hello there',
  forward_body: null,
  attachment_kind: null,
  is_voice: false,
  recipient_wrote_here: true,
  ...o,
});
const build = (items: AlertItem[], e = env()) => buildMessageAlertEmail({ envelope: e, items, linkBase: BASE });

Deno.test('escapes script tags in html', () => {
  const r = build([item({ body: '<script>alert(1)</script>' })]);
  assert(!r.html.includes('<script>'));
  assertStringIncludes(r.html, '&lt;script&gt;');
});

Deno.test('defangs links', () => {
  assertEquals(defangLinks('see https://evil.com/x now'), 'see evil[.]com/x now');
  assertEquals(defangLinks('www.evil.com'), 'www[.]evil[.]com');
  assertEquals(defangLinks('evil.com'), 'evil[.]com');
  const r = build([item({ body: 'go https://evil.com/x or www.evil.com or evil.com' })]);
  assert(!r.html.includes('http://evil'));
  assert(!r.html.includes('evil.com'));
  assert(!r.text.includes('evil.com'));
});

Deno.test('truncates at 140 code points without splitting emoji', () => {
  const body = '😀'.repeat(200);
  const r = build([item({ body })]);
  const line = r.text.split('\n').find((l) => l.startsWith('Anna Smith: '))!;
  const preview = line.slice('Anna Smith: '.length);
  assertEquals(Array.from(preview).length, 141);
  assert(preview.endsWith('…'));
  assertEquals(Array.from(preview).slice(0, 140).every((c) => c === '😀'), true);
});

Deno.test('header-injection name is neutralised', () => {
  const n = sanitiseDisplayName('Anna\r\nBcc: x@y');
  assert(!/[\r\n]/.test(n));
  const r = build([item({ author_name: 'Anna\r\nBcc: x@y' })]);
  assert(!/[\r\n]/.test(r.subject));
  assert(!/[\r\n]/.test(r.fromName));
  assertEquals(sanitiseDisplayName('A"<>,;\\`B'), 'AB');
  assertEquals(sanitiseDisplayName('  \r\n '), 'Someone');
  assertEquals(Array.from(sanitiseDisplayName('x'.repeat(100))).length, 40);
});

Deno.test('brand impersonation gets no single named sender', () => {
  const r = build([item({ author_name: 'Clarity Pledge Support' })]);
  assertEquals(r.fromName, 'Clarity Pledge');
  assertEquals(r.subject, 'New messages on Clarity Pledge');
});

Deno.test('one named sender gets quoted fromName', () => {
  assertEquals(build([item()]).fromName, '"Anna Smith (Clarity Pledge)"');
});

Deno.test('first-contact DM hides the text', () => {
  const r = build([item({ conversation_kind: 'dm', recipient_wrote_here: false, body: 'secret words', dm_other_name: 'Anna Smith' })]);
  assertStringIncludes(r.text, 'Anna Smith sent you a first message.');
  assert(!r.text.includes('secret words'));
  assert(!r.html.includes('secret words'));
});

Deno.test('single chat links to the chat, several to the list', () => {
  const one = build([item()]);
  assertStringIncludes(one.text, `${BASE}/chats/c/c1`);
  assertStringIncludes(one.html, 'Open the chat');
  const many = build([item(), item({ conversation_id: 'c2' })]);
  assertStringIncludes(many.text, `${BASE}/chats`);
  assert(!many.text.includes('/chats/c/'));
  assertStringIncludes(many.html, 'Open your chats');
  assertEquals(many.chatIds, ['c1', 'c2']);
});

Deno.test('subject variants', () => {
  assertEquals(build([item()]).subject, 'Anna wrote to you');
  assertEquals(build([item({ trigger: 'reply' })]).subject, 'Anna replied to you');
  assertEquals(build([item({ trigger: 'chatter' })]).subject, 'New messages in Book club');
  assertEquals(
    build([item(), item({ author_id: 'a2', author_name: 'Carl' })]).subject,
    'New messages on Clarity Pledge',
  );
});

Deno.test('previews for voice, shared point, forward', () => {
  assertStringIncludes(build([item({ is_voice: true, body: null })]).text, 'Voice message');
  assertStringIncludes(build([item({ attachment_kind: 'point', body: null })]).text, 'Shared a point');
  assertStringIncludes(build([item({ attachment_kind: 'story', body: null })]).text, 'Shared a story');
  assertStringIncludes(build([item({ body: null, forward_body: 'copied' })]).text, 'copied');
});

Deno.test('is_first and paused lines', () => {
  const none = build([item()]);
  assert(!none.text.includes("You're getting this"));
  assert(!none.text.includes("We'll stop emailing you"));
  const r = build([item()], env({ is_first: true, is_paused_notice: true }));
  assertStringIncludes(r.text, "You're getting this because someone wrote to you on Clarity Pledge.");
  assertStringIncludes(r.html, "We&#39;ll stop".replace('&#39;', "'"));
  assertStringIncludes(r.text, "Replies to this email don't reach Anna Smith. Answer in the chat.");
});

Deno.test('greeting', () => {
  assertStringIncludes(build([item()]).text, 'Hi Bob,');
  assertStringIncludes(build([item()], env({ to_name: null })).text, 'Hi,');
});
