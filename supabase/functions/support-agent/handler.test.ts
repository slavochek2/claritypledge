// Deno test: from supabase/functions, `deno test --config deno.json -A support-agent/`
// P1555. Each refusal sits next to the same call succeeding, so a handler that refuses everything cannot pass.
import { assertEquals, assertStringIncludes } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { handleSupport, NOT_CONFIGURED, teamSender, type SupportDeps } from './handler.ts';
import { buildMessageForm } from '../_shared/email-stop-link.ts';
import { buildTeamEmail } from '../_shared/support-agent.ts';
import type { TeamEmail } from '../_shared/support-agent.ts';

const USER = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const RUN = { status: 'run', message_id: 'm1', attempt: 1, question: 'Where do I start?', name: 'Ann', history: [] };
const model = (o: unknown, finishReason = 'STOP') => ({
  status: 200,
  body: { candidates: [{ finishReason, content: { parts: [{ text: typeof o === 'string' ? o : JSON.stringify(o) }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 } },
});

interface Log { rpc: Array<[string, Record<string, unknown>]>; emails: TeamEmail[]; models: number }
function deps(over: Partial<SupportDeps> = {}, answers: Record<string, unknown> = {}) {
  const log: Log = { rpc: [], emails: [], models: 0 };
  const d: SupportDeps = {
    cors: {}, envReady: true, aiReady: true, appUrl: 'https://app.example',
    authUser: async (t) => (t === 'good' ? USER : null),
    hasTerms: async () => true,
    rpc: async (name, args) => {
      log.rpc.push([name, args]);
      const defaults: Record<string, unknown> = { _support_begin: RUN, _support_finish: true, _support_send_begin: 'send' };
      return { data: answers[name] ?? defaults[name] ?? null, error: null };
    },
    account: async () => ({ email: 'ann@example.com', name: 'Ann' }),
    callModel: async () => { log.models++; return model({ answer: 'Prepare first.', links: [], offer_team: false }); },
    emailTeam: async (e) => { log.emails.push(e); return true; },
    ...over,
  };
  return { d, log };
}
const post = (body: unknown, token = 'good') =>
  new Request('https://x/support-agent', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
const ask = (text = 'Where do I start?') => post({ ask: { client_id: CLIENT, text } });
const send = (text = 'Please help') => post({ send: { client_id: CLIENT, text } });
const names = (log: Log) => log.rpc.map(([n]) => n);

Deno.test('ask: one question, one model call, one saved answer', async () => {
  const { d, log } = deps();
  const res = await handleSupport(ask(), d);
  assertEquals([res.status, (await res.json()).state], [200, 'done']);
  assertEquals(names(log), ['_support_begin', '_support_finish']);
  assertEquals(log.rpc[1][1].p_text, 'Prepare first.');
  assertEquals(log.emails.length, 0);
});

Deno.test('ask: in the store app a buying answer is saved as the approved line; elsewhere as written (P1897)', async () => {
  const buying = 'Open the plans page and press "Work with the founder".';
  for (const [flag, want, links] of [[true, "Plans can't be bought in the app. To upgrade or manage your plan, open the Pricing page on claritypledge.com in your browser and log in.", []], [undefined, buying, ['pricing']], ['yes', buying, ['pricing']]] as const) {
    let told = '';
    const { d, log } = deps({ callModel: async (r) => { told = r.systemInstruction.parts[0].text; return model({ answer: buying, links: ['pricing'], offer_team: false }); } });
    await handleSupport(post({ ask: { client_id: CLIENT, text: 'How do I buy it?' }, in_app: flag }), d);
    assertEquals([log.rpc[1][1].p_text, log.rpc[1][1].p_links], [want, [...links]]);
    assertEquals(told.includes('using the Android app'), flag === true);
  }
});

Deno.test('ask: signed out, hidden, AI off, key off, over the limit, terms: no model call', async () => {
  const cases: Array<[Partial<SupportDeps>, Record<string, unknown>, number, Request?]> = [
    [{}, {}, 401, post({ ask: { client_id: CLIENT, text: 'x' } }, 'bad')],
    [{}, { _support_begin: { status: 'hidden' } }, 404],
    [{}, { _support_begin: { status: 'disabled' } }, 503],
    [{ aiReady: false }, {}, 503],
    [{}, { _support_begin: { status: 'capped' } }, 429],
    [{}, { _support_begin: { status: 'running' } }, 202],
    [{}, { _support_begin: { status: 'done' } }, 200],
    [{ hasTerms: async () => false }, {}, 409],
    [{}, {}, 400, ask('x'.repeat(2001))],
  ];
  for (const [over, answers, want, req] of cases) {
    const { d, log } = deps(over, answers);
    assertEquals((await handleSupport(req ?? ask(), d)).status, want);
    assertEquals(log.models, 0);
  }
});

Deno.test('ask: a refused call costs nothing, an unknown one keeps its reservation, a bad answer is charged what it cost', async () => {
  const run = async (r: { status: number; body: unknown }) => {
    const { d, log } = deps({ callModel: async () => r });
    const res = await handleSupport(ask(), d);
    const [name, args] = log.rpc[1];
    return [res.status, name, args.p_code, args.p_cost === null ? null : Number(args.p_cost) > 0 ? 'charged' : 0];
  };
  assertEquals(await run({ status: 400, body: null }), [502, '_support_fail', 'http_400', 0]);
  assertEquals(await run({ status: 429, body: null }), [429, '_support_fail', 'http_429', 0]);
  assertEquals(await run({ status: 500, body: null }), [502, '_support_fail', 'http_500', null]);
  assertEquals(await run({ status: 0, body: null }), [502, '_support_fail', 'network', null]);
  assertEquals(await run(model('not json')), [502, '_support_fail', 'empty', 'charged']);
  assertEquals(await run(model('{"answer":"half', 'MAX_TOKENS')), [502, '_support_fail', 'cut', 'charged']);
});

Deno.test('ask: a late answer does not replace a newer attempt', async () => {
  const { d } = deps({}, { _support_finish: false });
  assertEquals((await handleSupport(ask(), d)).status, 202);
});

Deno.test('send: works with the AI off and without accepted terms, and calls no model', async () => {
  const { d, log } = deps({ aiReady: false, hasTerms: async () => false });
  const res = await handleSupport(send('Please help\r\nBcc: x@example.com'), d);
  assertEquals([res.status, (await res.json()).state], [200, 'sent']);
  assertEquals(log.models, 0);
  assertEquals(log.emails.length, 1);
  assertEquals(log.emails[0].replyTo, 'ann@example.com');
  assertStringIncludes(log.emails[0].text, 'Please help');
  assertStringIncludes(log.emails[0].text, `/admin/support?member=${USER}`);
  assertEquals(log.rpc[1], ['_support_send_finish', { p_owner: USER, p_client_id: CLIENT, p_ok: true }]);
});

Deno.test('send: a second tap, the limit and a hidden member send nothing', async () => {
  for (const [status, want] of [['already', 200], ['sending', 202], ['capped', 429], ['hidden', 404]] as const) {
    const { d, log } = deps({}, { _support_send_begin: status });
    assertEquals((await handleSupport(send(), d)).status, want);
    assertEquals(log.emails.length, 0);
  }
});

Deno.test('send: a failed or crashed send is recorded as failed', async () => {
  for (const over of [
    { emailTeam: async () => false },
    { emailTeam: async () => { throw new Error('down'); } },
    { account: async () => null },
  ] as Partial<SupportDeps>[]) {
    const { d, log } = deps(over);
    assertEquals((await handleSupport(send(), d)).status, 502);
    assertEquals(log.rpc[1][1].p_ok, false);
  }
});

Deno.test('send: still works after the AI failed and when its limit is reached', async () => {
  for (const [over, answers, want] of [
    [{ callModel: async () => ({ status: 500, body: null }) }, {}, 502],
    [{}, { _support_begin: { status: 'capped' } }, 429],
  ] as Array<[Partial<SupportDeps>, Record<string, unknown>, number]>) {
    const { d, log } = deps(over, answers);
    assertEquals((await handleSupport(ask(), d)).status, want);
    assertEquals((await handleSupport(send(), d)).status, 200);
    assertEquals(log.emails.length, 1);
  }
});

Deno.test('send: goes to the configured address, and fails without one or when the provider refuses', async () => {
  const email: TeamEmail = { subject: 's', text: 't', replyTo: 'ann@example.com' };
  const sentTo: string[] = [];
  const provider = (id: string | null) => async (to: string) => { sentTo.push(to); return id; };
  assertEquals(await teamSender('team@example.com', provider('id-1'))(email), true);
  assertEquals(await teamSender('team@example.com', provider(null))(email), false);
  assertEquals(sentTo, ['team@example.com', 'team@example.com']);
  assertEquals(await teamSender(NOT_CONFIGURED, provider('id-1'))(email), false);
  assertEquals(await teamSender('', provider('id-1'))(email), false);
  assertEquals(sentTo.length, 2);
});

Deno.test('malformed bodies are 400', async () => {
  for (const b of [null, {}, { ask: { client_id: 'x', text: 'a' } }, { ask: { client_id: CLIENT, text: '  ' } }, { send: { client_id: CLIENT } },
    { ask: { client_id: CLIENT, text: 'a' }, send: { client_id: CLIENT, text: 'a' } }]) {
    const { d, log } = deps();
    assertEquals((await handleSupport(post(b), d)).status, 400);
    assertEquals(log.rpc.length, 0);
  }
});

// Moved from vitest: email-stop-link reads Deno, which the app's type check cannot see.
Deno.test('the email to the team is plain text with the member as reply-to', () => {
  const email = buildTeamEmail({ ownerId: 'id-1', name: 'Ann', email: 'ann@example.com', text: 'help', appUrl: 'https://a.example' });
  const form = buildMessageForm({ kind: 'support_request', to: 't@example.com', html: '', ...email }, 'f', { html: '', text: email.text, unsubscribeUrl: null });
  assertEquals(form.get('h:Reply-To'), 'ann@example.com');
  assertEquals(form.has('html'), false);
  const other = buildMessageForm({ kind: 'demo_login', to: 't', subject: 's', html: '<p>', text: 't' }, 'f', { html: '<p>', text: 't', unsubscribeUrl: null });
  assertEquals(other.get('html'), '<p>');
  assertEquals(other.has('h:Reply-To'), false);
});
