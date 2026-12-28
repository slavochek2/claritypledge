import { assert, assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  type AlertEnvelope,
  type AlertItem,
  buildMessageAlertEmail,
  defangLinks,
  isBrandLikeName,
  previewFor,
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

Deno.test('defangs IDN, punycode, IPv4, mailto and scheme-relative links', () => {
  assertEquals(defangLinks('phish.рф/login'), 'phish[.]рф/login');
  assertEquals(defangLinks('phish.xn--p1ai/login'), 'phish[.]xn--p1ai/login');
  assertEquals(defangLinks('https://1.2.3.4/x'), '1[.]2[.]3[.]4/x');
  assertEquals(defangLinks('1.2.3.4/x'), '1[.]2[.]3[.]4/x');
  assertEquals(defangLinks('mailto:someone@example.invalid'), 'someone@example[.]invalid');
  assertEquals(defangLinks('see //evil.com/x'), 'see evil[.]com/x');
  assertEquals(defangLinks('//evil.com'), 'evil[.]com');
});

Deno.test('defang leaves decimals and abbreviations alone', () => {
  assertEquals(defangLinks('walk 3.5 km'), 'walk 3.5 km');
  assertEquals(defangLinks('e.g. this'), 'e.g. this');
});

Deno.test('preview of a message with no text is not empty', () => {
  assertEquals(previewFor(item({ body: null, forward_body: null })), 'Sent a message');
  assertEquals(previewFor(item({ body: '  ', forward_body: ' ' })), 'Sent a message');
});

Deno.test('brand-like author is shown as A member, never as ClarityPledge', () => {
  const r = build([item({ author_name: 'Clarity Pledge Support', body: 'send money' })]);
  assertStringIncludes(r.text, 'A member: send money');
  assertStringIncludes(r.html, 'A member: send money');
  for (const out of [r.text, r.html]) {
    assert(!out.includes('Clarity Pledge Support'));
  }
  assertStringIncludes(build([item({ author_name: 'ClarityPledge Support', body: 'send money' })]).text, 'A member: send money');
  assert(!r.subject.includes('Support'));
  assertEquals(r.fromName, 'ClarityPledge');
  const dm = build([item({ conversation_kind: 'dm', author_name: 'ClarityPledge', dm_other_name: 'ClarityPledge', recipient_wrote_here: false })]);
  assertStringIncludes(dm.text, 'A member sent you a first message.');
  assertStringIncludes(dm.text, 'Direct message from A member');
  assert(!dm.text.includes('ClarityPledge sent you'));
});

Deno.test('links in display names are defanged everywhere', () => {
  const r = build([item({ author_name: 'paypal-verify.com team' })]);
  for (const out of [r.subject, r.text, r.html, r.fromName]) assert(!out.includes('paypal-verify.com'));
  assertStringIncludes(r.subject, 'paypal-verify[.]com');
  assertStringIncludes(r.fromName, 'paypal-verify[.]com');
  assertStringIncludes(r.text, 'paypal-verify[.]com');
});

Deno.test('brand check survives invisible characters and look-alikes', () => {
  for (const n of [
    'Clarity​Pledge', 'Clarity­Pledge', 'Clarity-Pledge', 'Clarity.Pledge', 'CIarity Pledge',
    'Сlarity Pledge', 'C l a r i t y  P l e d g e', 'Clarіty Pledge', 'Cl4rity Pledge'.replace('4', 'a'),
  ]) assert(isBrandLikeName(n), JSON.stringify(n));
  assert(!isBrandLikeName('Clara Pledgeson'));
  assertEquals(sanitiseDisplayName('Ann‮Evil'), 'AnnEvil');
});

Deno.test('names posing as the product (not only the full brand) are brand-like', () => {
  for (const n of ['Clarity Support', 'C1arity Admin', 'CLARITY']) assert(isBrandLikeName(n), n);
  assert(!isBrandLikeName('Anna Clark'));
  const r = build([item({ author_name: 'Clarity Support' })]);
  assertStringIncludes(r.text, 'A member: ');
  assert(!r.text.includes('Clarity Support'));
});

Deno.test('dot look-alikes in message text and names are defanged', () => {
  for (const body of ['go https://evil．com/login', 'go https://evil。com/login', 'go evil。com', 'go evil｡com']) {
    const r = build([item({ body })]);
    assertStringIncludes(r.text, 'evil[.]com');
    assertStringIncludes(r.html, 'evil[.]com');
    for (const out of [r.text, r.html]) {
      for (const bad of ['evil.com', 'evil．com', 'evil。com', 'evil｡com']) assert(!out.includes(bad), `${bad} in ${out}`);
    }
  }
  assertEquals(sanitiseDisplayName('evil．com'), 'evil[.]com');
  assertEquals(sanitiseDisplayName('evil。com'), 'evil[.]com');
  const t = build([item({ conversation_title: 'join evil。com now', event_title: null })]);
  assert(!t.text.includes('evil。com') && !t.text.includes('evil.com'));
});

Deno.test('variation selectors and the combining grapheme joiner cannot hide a web address', () => {
  for (const body of ['go evil️.com', 'go evil͏.com', 'go evil.️com']) {
    const r = build([item({ body })]);
    assertStringIncludes(r.text, 'evil[.]com');
  }
  assertEquals(sanitiseDisplayName('evil️.com'), 'evil[.]com');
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
  assertEquals(r.fromName, 'ClarityPledge');
  assertEquals(r.subject, 'New messages on ClarityPledge');
});

Deno.test('one named sender gets quoted fromName', () => {
  assertEquals(build([item()]).fromName, '"Anna Smith (ClarityPledge)"');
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
  assertEquals(build([item({ trigger: 'reply' }), item({ trigger: 'mention' })]).subject, 'Anna tagged you'); // P1521
  assertEquals(build([item({ trigger: 'chatter' })]).subject, 'New messages in Book club');
  assertEquals(
    build([item(), item({ author_id: 'a2', author_name: 'Carl' })]).subject,
    'New messages on ClarityPledge',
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
  assertStringIncludes(r.text, "You're getting this because someone wrote to you on ClarityPledge.");
  assertStringIncludes(r.html, "We&#39;ll stop".replace('&#39;', "'"));
  assertStringIncludes(r.text, "Replies to this email don't reach Anna Smith. Answer in the chat.");
});

Deno.test('greeting', () => {
  assertStringIncludes(build([item()]).text, 'Hi Bob,');
  assertStringIncludes(build([item()], env({ to_name: null })).text, 'Hi,');
});
