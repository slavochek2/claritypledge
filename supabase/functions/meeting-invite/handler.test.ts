// Deno test: run from the repo root with
//   deno test --config supabase/functions/deno.json -A supabase/functions/meeting-invite/
//
// P1748 email invites. Every gate of createHandler, exercised with fakes that record their calls. Each refusal
// sits next to the same call succeeding (the control), so a handler that refuses everything cannot pass.
import { assert, assertEquals, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createHandler, loginTo, nameFromEmail, type InviteDeps, type RpcResult } from './handler.ts';

const HOST = '11111111-1111-4111-8111-111111111111';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const APP = 'https://app.test';
const TICKET = 'T'.repeat(43);
const CODE = 'abc123';
const ACCOUNT = { id: '22222222-2222-4222-8222-222222222222' };
const OK_PEEK = { state: 'ok', code: CODE, email: 'guest@example.com', has_account: true, host_name: 'Hanna' };

type Calls = {
  rpc: { fn: string; args: Record<string, unknown> }[];
  find: string[];
  create: { email: string; name: string }[];
  reset: { id: string; name: string }[];
  terms: { id: string; version: string }[];
  mint: string[];
  send: { to: string; hostName: string; meetingName: string | null; url: string; live: boolean }[];
  forget: string[];
};

type Over = Partial<InviteDeps> & {
  peek?: RpcResult;
  prepare?: RpcResult;
  redeem?: RpcResult;
};

function setup(over: Over = {}) {
  const calls: Calls = { rpc: [], find: [], create: [], reset: [], terms: [], mint: [], send: [], forget: [] };
  const { peek, prepare, redeem, ...depOver } = over;
  const deps: InviteDeps = {
    corsHeaders: { 'Access-Control-Allow-Origin': 'https://claritypledge.com' },
    appUrl: APP,
    getUserId: (t) => Promise.resolve(t === 'bad' ? null : HOST),
    rpc: (fn, args) => {
      calls.rpc.push({ fn, args });
      if (fn === 'circle_invite_prepare') return Promise.resolve(prepare ?? { data: { outcome: 'send', host_name: 'Hanna' }, error: null });
      if (fn === 'circle_invite_peek') return Promise.resolve(peek ?? { data: OK_PEEK, error: null });
      if (fn === 'circle_invite_redeem') return Promise.resolve(redeem ?? { data: { outcome: 'member', code: CODE }, error: null });
      return Promise.resolve({ data: null, error: { message: 'unknown rpc' } });
    },
    hashTicket: (t) => Promise.resolve(`hash(${t})`),
    newTicket: () => TICKET,
    isCurrentTermsVersion: (v) => v === 'v9',
    findAccount: (e) => {
      calls.find.push(e);
      return Promise.resolve(ACCOUNT);
    },
    createAccount: (email, name) => {
      calls.create.push({ email, name });
      return Promise.resolve(ACCOUNT);
    },
    resetUnconfirmed: (id, name) => {
      calls.reset.push({ id, name });
      return Promise.resolve('confirmed');
    },
    setPendingTerms: (id, version) => {
      calls.terms.push({ id, version });
      return Promise.resolve('nonce-1');
    },
    mintSignIn: (e) => {
      calls.mint.push(e);
      return Promise.resolve('hashed-link');
    },
    isCallLive: () => Promise.resolve(false),
    sendInvite: (o) => {
      calls.send.push(o);
      return Promise.resolve(true);
    },
    forgetInvite: (h) => {
      calls.forget.push(h);
      return Promise.resolve();
    },
    ...depOver,
  };
  return { handler: createHandler(deps), calls };
}

function post(body: unknown, token: string | null = 'good'): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Request('https://x.test/functions/v1/meeting-invite', { method: 'POST', headers, body: JSON.stringify(body) });
}

const sendBody = (over: Record<string, unknown> = {}) => ({ action: 'send', conversation_id: CONV, email: 'guest@example.com', ...over });
const redeemBody = (over: Record<string, unknown> = {}) => ({ action: 'redeem', t: TICKET, termsVersion: 'v9', ...over });
const rpcNames = (c: Calls) => c.rpc.map((r) => r.fn);
const loginFor = (code: string | null) => `/login?redirect=${encodeURIComponent(code ? `/m/${code}` : '/chat')}`;

async function json(res: Response) {
  return await res.json();
}

// ---------- helpers ----------

Deno.test('loginTo: meeting code goes to /m/<code> behind login, none goes to /chat', () => {
  assertEquals(loginTo('abc123'), '/login?redirect=%2Fm%2Fabc123');
  assertEquals(loginTo(null), '/login?redirect=%2Fchat');
  assertEquals(loginTo(undefined), '/login?redirect=%2Fchat');
  assertEquals(loginTo('a b'), `/login?redirect=${encodeURIComponent('/m/a%20b')}`);
});

Deno.test('nameFromEmail: local part, separators to spaces, capped, fallback Guest', () => {
  assertEquals(nameFromEmail('jane.doe@example.com'), 'jane doe');
  assertEquals(nameFromEmail('a_b+c-d@example.com'), 'a b c d');
  assertEquals(nameFromEmail('x'.repeat(150) + '@example.com').length, 100);
  assertEquals(nameFromEmail('...@example.com'), 'Guest');
});

// ---------- transport ----------

Deno.test('OPTIONS answers 200 with no body and touches nothing', async () => {
  const { handler, calls } = setup();
  const res = await handler(new Request('https://x.test/', { method: 'OPTIONS' }));
  assertEquals(res.status, 200);
  assertEquals(await res.text(), '');
  assertEquals(calls.rpc.length, 0);
});

Deno.test('GET is 405; POST of a valid peek is not', async () => {
  const { handler } = setup();
  const res = await handler(new Request('https://x.test/', { method: 'GET' }));
  assertEquals(res.status, 405);
  assertEquals((await json(res)).error, 'method_not_allowed');
  assertEquals((await handler(post({ action: 'peek', t: TICKET }))).status, 200);
});

Deno.test('malformed ticket is 400 for peek and redeem, with no rpc; a well-formed one passes', async () => {
  for (const action of ['peek', 'redeem']) {
    for (const t of ['short', 'has space '.repeat(6), 'x'.repeat(65), undefined, 42]) {
      const { handler, calls } = setup();
      const res = await handler(post({ action, t, termsVersion: 'v9' }));
      assertEquals(res.status, 400, `${action} ${String(t)}`);
      assertEquals((await json(res)).error, 'invalid_ticket');
      assertEquals(calls.rpc.length, 0);
    }
    const { handler } = setup();
    assertEquals((await handler(post({ action, t: TICKET, termsVersion: 'v9' }))).status, 200);
  }
});

Deno.test('unknown action is 400 bad_request even with a good ticket', async () => {
  const { handler, calls } = setup();
  const res = await handler(post({ action: 'frobnicate', t: TICKET }));
  assertEquals(res.status, 400);
  assertEquals((await json(res)).error, 'bad_request');
  assertEquals(calls.rpc.length, 0);
});

Deno.test('a thrown dependency is a 500 internal', async () => {
  const { handler } = setup({ hashTicket: () => Promise.reject(new Error('boom')) });
  const orig = console.error;
  console.error = () => {};
  try {
    const res = await handler(post({ action: 'peek', t: TICKET }));
    assertEquals(res.status, 500);
    assertEquals((await json(res)).error, 'internal');
  } finally {
    console.error = orig;
  }
});

// ---------- send ----------

Deno.test('send: missing or invalid bearer is 401 and the rpc is never called', async () => {
  for (const token of [null, 'bad']) {
    const { handler, calls } = setup();
    const res = await handler(post(sendBody(), token));
    assertEquals(res.status, 401);
    assertEquals((await json(res)).error, 'not_signed_in');
    assertEquals(calls.rpc.length, 0);
    assertEquals(calls.send.length, 0);
  }
  const { handler } = setup();
  assertEquals((await handler(post(sendBody()))).status, 200);
});

Deno.test('send: non-Bearer scheme is 401', async () => {
  const { handler, calls } = setup();
  const req = new Request('https://x.test/', {
    method: 'POST',
    headers: { Authorization: 'Basic good' },
    body: JSON.stringify(sendBody()),
  });
  assertEquals((await handler(req)).status, 401);
  assertEquals(calls.rpc.length, 0);
});

Deno.test('send: bad conversation id is 400 bad_request, no rpc', async () => {
  for (const conversation_id of ['nope', '', 7, undefined]) {
    const { handler, calls } = setup();
    const res = await handler(post(sendBody({ conversation_id })));
    assertEquals(res.status, 400);
    assertEquals((await json(res)).error, 'bad_request');
    assertEquals(calls.rpc.length, 0);
  }
});

Deno.test('send: bad email is 400 bad_email, no rpc', async () => {
  for (const email of ['', 'nope', 'a@b', 'a b@example.com', 5, undefined, `${'a'.repeat(250)}@x.com`]) {
    const { handler, calls } = setup();
    const res = await handler(post(sendBody({ email })));
    assertEquals(res.status, 400, String(email));
    assertEquals((await json(res)).error, 'bad_email');
    assertEquals(calls.rpc.length, 0);
  }
});

Deno.test('send: rpc error codes map to their status and string', async () => {
  const cases: [string | undefined, number, string][] = [
    ['42501', 403, 'not_allowed'],
    ['55000', 409, 'full'],
    ['54000', 429, 'too_many'],
    ['22023', 400, 'bad_email'],
    ['XX000', 500, 'internal'],
    [undefined, 500, 'internal'],
  ];
  const orig = console.error;
  console.error = () => {};
  try {
    for (const [code, status, error] of cases) {
      const { handler, calls } = setup({ prepare: { data: null, error: { code, message: 'm' } } });
      const res = await handler(post(sendBody()));
      assertEquals(res.status, status, String(code));
      assertEquals((await json(res)).error, error);
      assertEquals(calls.send.length, 0);
      assertEquals(calls.forget.length, 0);
    }
  } finally {
    console.error = orig;
  }
});

Deno.test('send: outcome skip answers {ok:true} and mails nothing; outcome send mails once', async () => {
  for (const outcome of ['skip', undefined, 'weird']) {
    const { handler, calls } = setup({ prepare: { data: { outcome }, error: null } });
    const res = await handler(post(sendBody()));
    assertEquals(res.status, 200);
    assertEquals(await json(res), { ok: true });
    assertEquals(calls.send.length, 0);
    assertEquals(calls.forget.length, 0);
  }
  const { handler, calls } = setup();
  const res = await handler(post(sendBody()));
  assertEquals(res.status, 200);
  assertEquals(await json(res), { ok: true });
  assertEquals(calls.send.length, 1);
});

Deno.test('send: URL carries the ticket, the stored hash is the hash of that ticket, email is normalised', async () => {
  const { handler, calls } = setup();
  await handler(post(sendBody({ email: '  Guest@Example.COM ' })));
  assertEquals(calls.rpc.length, 1);
  const { fn, args } = calls.rpc[0];
  assertEquals(fn, 'circle_invite_prepare');
  assertEquals(args, { p_uid: HOST, p_conversation: CONV, p_email: 'guest@example.com', p_token_hash: `hash(${TICKET})` });
  assertEquals(calls.send[0].to, 'guest@example.com');
  assertEquals(calls.send[0].hostName, 'Hanna');
  assertEquals(calls.send[0].url, `${APP}/auth/meeting-invite?ticket=${TICKET}`);
  // The raw ticket is never stored.
  assertFalse(Object.values(args).includes(TICKET));
});

Deno.test('send: missing host name falls back to Someone', async () => {
  const { handler, calls } = setup({ prepare: { data: { outcome: 'send', host_name: '  ' }, error: null } });
  await handler(post(sendBody()));
  assertEquals(calls.send[0].hostName, 'Someone');
});

Deno.test('send: mail failure is 502 and forgets exactly the stored hash', async () => {
  const s = setup();
  const sent: unknown[] = [];
  const forgotten: string[] = [];
  const s2 = setup({
    sendInvite: (o) => {
      sent.push(o);
      return Promise.resolve(false);
    },
    forgetInvite: (h) => {
      forgotten.push(h);
      return Promise.resolve();
    },
  });
  const res = await s2.handler(post(sendBody()));
  assertEquals(res.status, 502);
  assertEquals((await json(res)).error, 'send_failed');
  assertEquals(sent.length, 1);
  assertEquals(forgotten, [`hash(${TICKET})`]);
  assertEquals(s2.calls.rpc[0].args.p_token_hash, forgotten[0]);
  // Control: a successful send forgets nothing.
  await s.handler(post(sendBody()));
  assertEquals(s.calls.forget.length, 0);
});

// ---------- peek ----------

Deno.test('peek ok: returns the card fields and spends nothing', async () => {
  const { handler, calls } = setup({
    peek: {
      data: { ...OK_PEEK, host_avatar_url: 'u', host_avatar_color: '#fff', host_has_pledged: true },
      error: null,
    },
  });
  const res = await handler(post({ action: 'peek', t: TICKET }));
  assertEquals(res.status, 200);
  assertEquals(await json(res), {
    state: 'ok',
    email: 'guest@example.com',
    hasAccount: true,
    hostName: 'Hanna',
    hostAvatarUrl: 'u',
    hostAvatarColor: '#fff',
    hostHasPledged: true,
  });
  assertEquals(rpcNames(calls), ['circle_invite_peek']);
  assertEquals(calls.rpc[0].args, { p_token_hash: `hash(${TICKET})` });
  assertEquals(calls.find.length + calls.create.length + calls.reset.length + calls.terms.length + calls.mint.length, 0);
});

Deno.test('peek ok: missing optional fields default to null/false', async () => {
  const { handler } = setup({ peek: { data: { state: 'ok', email: 'guest@example.com' }, error: null } });
  const body = await json(await handler(post({ action: 'peek', t: TICKET })));
  assertEquals(body.hasAccount, false);
  assertEquals(body.hostName, null);
  assertEquals(body.hostAvatarUrl, null);
  assertEquals(body.hostAvatarColor, null);
  assertEquals(body.hostHasPledged, false);
});

Deno.test('peek: non-ok states redirect to login for the meeting page; no code goes to /chat', async () => {
  for (const state of ['used', 'expired', 'restricted', 'gone']) {
    const { handler } = setup({ peek: { data: { state, code: CODE }, error: null } });
    const body = await json(await handler(post({ action: 'peek', t: TICKET })));
    assertEquals(body.state, state);
    assertEquals(body.to, '/login?redirect=%2Fm%2Fabc123');
    assertFalse('email' in body);
    const { handler: h2 } = setup({ peek: { data: { state, code: null }, error: null } });
    assertEquals((await json(await h2(post({ action: 'peek', t: TICKET })))).to, '/login?redirect=%2Fchat');
  }
});

Deno.test('peek: rpc error answers state gone with /chat login', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { handler } = setup({ peek: { data: null, error: { message: 'x' } } });
    const body = await json(await handler(post({ action: 'peek', t: TICKET })));
    assertEquals(body, { state: 'gone', to: loginFor(null) });
  } finally {
    console.error = orig;
  }
});

// ---------- redeem ----------

const minted = (to: string) => new URL(to, 'https://x.test');

Deno.test('redeem: terms version not current is 400 and nothing else is called', async () => {
  for (const termsVersion of ['v1', undefined, 9]) {
    const { handler, calls } = setup();
    const res = await handler(post(redeemBody({ termsVersion })));
    assertEquals(res.status, 400);
    assertEquals((await json(res)).error, 'invalid_terms_version');
    assertEquals(calls.rpc.length, 0);
    assertEquals(calls.find.length + calls.create.length + calls.mint.length, 0);
  }
  const { handler } = setup();
  assertEquals((await handler(post(redeemBody()))).status, 200);
});

Deno.test('redeem: a peek state that is not ok goes to login and nothing is touched', async () => {
  for (const state of ['restricted', 'used', 'expired', 'gone']) {
    const { handler, calls } = setup({ peek: { data: { state, code: CODE, email: 'admin@example.com' }, error: null } });
    const body = await json(await handler(post(redeemBody())));
    assertEquals(body.to, '/login?redirect=%2Fm%2Fabc123');
    assertEquals(body.outcome, state);
    assertEquals(rpcNames(calls), ['circle_invite_peek']);
    assertEquals(calls.find.length + calls.create.length + calls.reset.length + calls.terms.length + calls.mint.length, 0);
  }
});

Deno.test('redeem: peek rpc error goes to login, nothing touched', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { handler, calls } = setup({ peek: { data: null, error: { message: 'x' } } });
    const body = await json(await handler(post(redeemBody())));
    assertEquals(body, { to: loginFor(null), outcome: 'error' });
    assertEquals(calls.find.length + calls.create.length + calls.mint.length, 0);
  } finally {
    console.error = orig;
  }
});

Deno.test('redeem: new address creates the account with the given name, spends for that id, sets terms, signs in as signup', async () => {
  const { handler, calls } = setup({ findAccount: () => Promise.resolve(null) });
  const res = await handler(post(redeemBody({ name: '  Gina  ' })));
  assertEquals(res.status, 200);
  assertEquals(calls.create, [{ email: 'guest@example.com', name: 'Gina' }]);
  const redeemCall = calls.rpc.find((r) => r.fn === 'circle_invite_redeem')!;
  assertEquals(redeemCall.args, { p_token_hash: `hash(${TICKET})`, p_uid: ACCOUNT.id });
  assertEquals(calls.terms, [{ id: ACCOUNT.id, version: 'v9' }]);
  assertEquals(calls.mint, ['guest@example.com']);
  const u = minted((await json(res)).to);
  assertEquals(u.pathname, '/auth/verify');
  assertEquals(u.searchParams.get('token_hash'), 'hashed-link');
  assertEquals(u.searchParams.get('type'), 'magiclink');
  assertEquals(u.searchParams.get('redirect'), `/m/${CODE}`);
  assertEquals(u.searchParams.get('source'), 'signup');
  assertEquals(u.searchParams.get('terms_nonce'), 'nonce-1');
});

Deno.test('redeem: no name given derives it from the email', async () => {
  const { handler, calls } = setup({
    peek: { data: { ...OK_PEEK, email: 'jane.doe@example.com' }, error: null },
    findAccount: () => Promise.resolve(null),
  });
  await handler(post(redeemBody()));
  assertEquals(calls.create[0].name, 'jane doe');
});

Deno.test('redeem: existing confirmed account is not created or given terms; link has no source or nonce', async () => {
  const { handler, calls } = setup(); // resetUnconfirmed -> 'confirmed'
  const res = await handler(post(redeemBody()));
  assertEquals(calls.create.length, 0);
  assertEquals(calls.terms.length, 0);
  assertEquals(calls.reset.length, 1);
  assertEquals(calls.mint.length, 1);
  const u = minted((await json(res)).to);
  assertEquals(u.pathname, '/auth/verify');
  assertFalse(u.searchParams.has('source'));
  assertFalse(u.searchParams.has('terms_nonce'));
});

Deno.test('redeem: existing unconfirmed account (reset) carries the terms nonce', async () => {
  const { handler, calls } = setup({ resetUnconfirmed: () => Promise.resolve('reset') });
  const u = minted((await json(await handler(post(redeemBody())))).to);
  assertEquals(calls.create.length, 0);
  assertEquals(calls.terms.length, 1);
  assertEquals(u.searchParams.get('terms_nonce'), 'nonce-1');
  assertEquals(u.searchParams.get('source'), 'signup');
});

Deno.test('redeem: createAccount race (null) finds the account again and proceeds', async () => {
  let finds = 0;
  const { handler, calls } = setup({
    findAccount: () => Promise.resolve(finds++ === 0 ? null : ACCOUNT),
    createAccount: () => Promise.resolve(null),
    resetUnconfirmed: () => Promise.resolve('reset'),
  });
  const res = await handler(post(redeemBody()));
  assertEquals(finds, 2);
  assert(minted((await json(res)).to).pathname === '/auth/verify');
  assertEquals(calls.mint.length, 1);
  assertEquals(calls.rpc.find((r) => r.fn === 'circle_invite_redeem')!.args.p_uid, ACCOUNT.id);
  // The racing press still activates the unconfirmed account the other press brought in.
  assertEquals(calls.terms.length, 1);
});

Deno.test('redeem: createAccount race that finds an already-confirmed account treats it as existing (P1748 review round 10)', async () => {
  let finds = 0;
  const { handler, calls } = setup({
    findAccount: () => Promise.resolve(finds++ === 0 ? null : ACCOUNT),
    createAccount: () => Promise.resolve(null),
    resetUnconfirmed: () => Promise.resolve('confirmed'),
  });
  const u = minted((await json(await handler(post(redeemBody())))).to);
  assertEquals(u.pathname, '/auth/verify');
  assertEquals(calls.terms.length, 0, 'a confirmed account is not a sign-up: no pending terms, same as the found path');
  assertEquals(u.searchParams.get('source'), null);
});

Deno.test('redeem: race where the account vanishes again goes to login, nothing spent', async () => {
  const { handler, calls } = setup({
    findAccount: () => Promise.resolve(null),
    createAccount: () => Promise.resolve(null),
  });
  const body = await json(await handler(post(redeemBody())));
  assertEquals(body.to, loginFor(CODE));
  assertFalse(rpcNames(calls).includes('circle_invite_redeem'));
  assertEquals(calls.mint.length, 0);
});

Deno.test('redeem: resetUnconfirmed false goes to login and the redeem rpc is not called', async () => {
  const { handler, calls } = setup({ resetUnconfirmed: () => Promise.resolve(false) });
  const body = await json(await handler(post(redeemBody())));
  assertEquals(body, { to: loginFor(CODE), outcome: 'error' });
  assertFalse(rpcNames(calls).includes('circle_invite_redeem'));
  assertEquals(calls.mint.length, 0);
  assertEquals(calls.terms.length, 0);
});

Deno.test('redeem: outcomes that did not spend this ticket go to login and mint nothing', async () => {
  for (const outcome of ['used', 'expired', 'mismatch', 'restricted']) {
    const { handler, calls } = setup({ redeem: { data: { outcome, code: CODE }, error: null } });
    const body = await json(await handler(post(redeemBody())));
    assertEquals(body.to, loginFor(CODE), outcome);
    assertEquals(body.outcome, outcome);
    assertEquals(calls.mint.length, 0);
    assertEquals(calls.terms.length, 0);
  }
});

Deno.test('redeem: redeem rpc error goes to login and mints nothing', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { handler, calls } = setup({ redeem: { data: null, error: { message: 'x' } } });
    const body = await json(await handler(post(redeemBody())));
    assertEquals(body, { to: loginFor(CODE), outcome: 'error' });
    assertEquals(calls.mint.length, 0);
  } finally {
    console.error = orig;
  }
});

Deno.test('redeem: member, ask, full and gone all mint a sign-in link', async () => {
  for (const outcome of ['member', 'ask', 'full', 'gone']) {
    const { handler, calls } = setup({ redeem: { data: { outcome, code: 'zzz' }, error: null } });
    const body = await json(await handler(post(redeemBody())));
    assertEquals(body.outcome, outcome);
    assertEquals(calls.mint, ['guest@example.com']);
    const u = minted(body.to);
    assertEquals(u.pathname, '/auth/verify', outcome);
    assertEquals(u.searchParams.get('redirect'), '/m/zzz');
  }
});

Deno.test('redeem: pending (a new account, no profile yet) signs in to the link page, which takes the seat', async () => {
  const { handler, calls } = setup({ redeem: { data: { outcome: 'pending', code: 'zzz' }, error: null } });
  const body = await json(await handler(post(redeemBody())));
  assertEquals(body.outcome, 'pending');
  assertEquals(calls.mint, ['guest@example.com']);
  assertEquals(minted(body.to).searchParams.get('redirect'), '/m/zzz');
});

Deno.test('redeem: no code anywhere signs in to /chat', async () => {
  const { handler } = setup({
    peek: { data: { ...OK_PEEK, code: null }, error: null },
    redeem: { data: { outcome: 'member', code: null }, error: null },
  });
  const u = minted((await json(await handler(post(redeemBody())))).to);
  assertEquals(u.searchParams.get('redirect'), '/chat');
});

Deno.test('redeem: mintSignIn null goes to login', async () => {
  const { handler } = setup({ mintSignIn: () => Promise.resolve(null) });
  const body = await json(await handler(post(redeemBody())));
  assertEquals(body, { to: loginFor(CODE), outcome: 'error' });
});

Deno.test('redeem: setPendingTerms null goes to login and mintSignIn is not called', async () => {
  const { handler, calls } = setup({
    resetUnconfirmed: () => Promise.resolve('reset'),
    setPendingTerms: () => Promise.resolve(null),
  });
  const body = await json(await handler(post(redeemBody())));
  assertEquals(body, { to: loginFor(CODE), outcome: 'error' });
  assertEquals(calls.mint.length, 0);
});

Deno.test('email: control characters in the host name never reach the subject or the text', async () => {
  const { buildMeetingInvite } = await import('./email.ts');
  const m = buildMeetingInvite('Ada\r\nBcc: someone@example.com\u0007', 'https://example.com/i', false);
  if (Array.from(m.subject).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) throw new Error(`subject carries a control character: ${JSON.stringify(m.subject)}`);
  if (!m.subject.startsWith('Ada Bcc: someone@example[.]com invites you')) throw new Error(`subject: ${JSON.stringify(m.subject)}`);
  if (/Ada[\r\n]/.test(m.text)) throw new Error('text carries the raw line break');
});

// ---------- P1852: the email says whether the meeting is happening now ----------

Deno.test('email: live says "happening now" in subject, preheader, HTML and text; neutral says it nowhere', async () => {
  const { buildMeetingInvite } = await import('./email.ts');
  const url = 'https://example.com/auth/meeting-invite?ticket=T';
  const live = buildMeetingInvite('Hanna', url, true);
  const neutral = buildMeetingInvite('Hanna', url, false);
  assertEquals(live.subject, 'Happening now: Hanna invites you to a meeting');
  assertEquals(neutral.subject, 'Hanna invites you to a meeting');
  const body = (html: string) => html.slice(html.indexOf('<body'));
  // The preheader and the paragraph are two separate sentences in the body.
  assertEquals(body(live.html).match(/Hanna invites you to a meeting happening now\./g)?.length, 2);
  assert(live.text.startsWith('Hanna invites you to a meeting happening now.'));
  assertFalse(/happening now/i.test(neutral.subject + neutral.html + neutral.text));
  assertEquals(body(neutral.html).match(/Hanna invites you to a meeting\./g)?.length, 2);
  for (const m of [live, neutral]) {
    for (const part of [m.html, m.text]) {
      assert(part.includes('Join meeting'));
      assert(part.includes(url));
      assert(part.includes('once and for 7 days'));
      assertFalse(/shared understanding|Open the invite/i.test(part));
    }
  }
});

// ---------- P1947: the email carries the name the host typed ----------

Deno.test('email: a named meeting says its name after a colon, live and not; an unnamed one is word for word as before', async () => {
  const { buildMeetingInvite } = await import('./email.ts');
  const url = 'https://example.com/i';
  const named = buildMeetingInvite('Slava', url, false, 'Product demo');
  const live = buildMeetingInvite('Slava', url, true, 'Product demo');
  assertEquals(named.subject, 'Slava invites you to a meeting: Product demo');
  assertEquals(live.subject, 'Happening now: Slava invites you to a meeting: Product demo');
  assert(named.text.startsWith('Slava invites you to a meeting: Product demo\n'));
  assert(live.text.startsWith('Slava invites you to a meeting happening now: Product demo\n'));
  for (const blank of [null, '', '   ', '\n']) {
    assertEquals(buildMeetingInvite('Slava', url, true, blank), buildMeetingInvite('Slava', url, true));
    assertEquals(buildMeetingInvite('Slava', url, false, blank), buildMeetingInvite('Slava', url, false));
  }
});

Deno.test('email: a line break or markup in the meeting name stays on one line and is escaped', async () => {
  const { buildMeetingInvite } = await import('./email.ts');
  for (const br of ['\n', '\r\n', '\u0085', '\u2028', '\u2029', '\u0000']) {
    const m = buildMeetingInvite('Slava', 'https://example.com/i', false, `Product${br}Bcc: someone`);
    assertEquals(m.subject, 'Slava invites you to a meeting: Product Bcc: someone');
    assert(m.text.startsWith('Slava invites you to a meeting: Product Bcc: someone\n'));
  }
  const m = buildMeetingInvite('Slava', 'https://example.com/i', false, '<img src=x>');
  assertFalse(m.html.includes('<img src=x>'));
  assert(m.html.includes('&lt;img src=x&gt;'));
});

Deno.test('email: the meeting name cannot carry a live link, hidden or direction-changing characters, or half an emoji', async () => {
  const { buildMeetingInvite } = await import('./email.ts');
  const url = 'https://example.com/i';
  const subject = (host: string, name: string) => buildMeetingInvite(host, url, false, name).subject;
  assertEquals(subject('Slava', 'Verify: https://evil.example/login'), 'Slava invites you to a meeting: Verify: evil[.]example/login');
  assertEquals(subject('Slava', '\u202Eomed\u202C'), 'Slava invites you to a meeting: omed');
  assertEquals(subject('Slava', '\u200B'), 'Slava invites you to a meeting'); // nothing visible: as if unnamed
  assertEquals(subject('Slava', `a${'🚀'.repeat(59)}`), `Slava invites you to a meeting: a${'🚀'.repeat(59)}`);
  assertEquals(subject('Slava', "v2.0 & Q1 (Anna's)"), "Slava invites you to a meeting: v2.0 & Q1 (Anna's)"); // ordinary names are untouched
});

// ---------- P1959: the host's name gets the same clean-up as the meeting's name ----------

const INVITE_URL = 'https://app.test/auth/meeting-invite?ticket=T';
// Control characters, line separators, and invisible or direction-changing characters.
const UNSEEN = /[\p{Cc}\p{Cf}\p{DI}\u2028\u2029]/u;

/** The three places a person can read the host's name: the subject, the visible HTML and the plain text. */
async function inviteFrom(host: string, live = false, meetingName: string | null = null) {
  const { buildMeetingInvite } = await import('./email.ts');
  const m = buildMeetingInvite(host, INVITE_URL, live, meetingName);
  return {
    ...m,
    title: m.html.match(/<title>([^]*?)<\/title>/)![1],
    preheader: m.html.match(/<div style="display:none[^>]*>([^]*?)&#8203;/)![1],
    paragraph: m.html.match(/<p style="margin:0 0 16px;[^>]*>([^]*?)<\/p>/)![1].trim(),
    line: m.text.split('\n\nJoin meeting:')[0],
  };
}

Deno.test("email: a web address, a line break and hidden characters in the host's name are cleaned in the subject, HTML and text", async () => {
  for (const live of [false, true]) {
    const m = await inviteFrom('Ada\r\nhttps://example.com/x\u200B \u202EB\u0085C\u2028D', live);
    const host = 'Ada example[.]com/x B C D';
    const sentence = `${host} invites you to a meeting${live ? ' happening now' : ''}.`;
    const subject = `${live ? 'Happening now: ' : ''}${host} invites you to a meeting`;
    assertEquals(m.subject, subject);
    assertEquals(m.title, subject);
    assertEquals(m.preheader, sentence);
    assertEquals(m.paragraph, sentence);
    assertEquals(m.line, sentence);
    for (const part of [m.subject, m.title, m.preheader, m.paragraph, m.line]) assertFalse(UNSEEN.test(part));
    assertFalse((m.subject + m.html + m.text).includes('example.com'));
  }
});

Deno.test("email: the host's name and the meeting's name come out the same for the same words, in the subject, HTML and text", async () => {
  const cases: [string, string][] = [
    ['www.example.org', 'www[.]example[.]org'],
    ['example\u3002com', 'example[.]com'],
    ['Ada\tB', 'Ada B'],
    ['a\u00ADb', 'ab'],
    ['Ada\uFE0F', 'Ada'],
    ['\uFF21da', 'Ada'],
    ['x'.repeat(200), `${'x'.repeat(140)}…`],
  ];
  for (const [words, shown] of cases) {
    const m = await inviteFrom(words, false, words);
    const sentence = `${shown} invites you to a meeting: ${shown}`;
    for (const part of [m.subject, m.title, m.preheader, m.paragraph, m.line]) assertEquals(part, sentence);
  }
});

Deno.test("email: an ordinary host's name comes out exactly as written", async () => {
  const names = ['Dr. Anna', 'Zoë Müller', "Siobhán O'Brien", 'D’Arcy Jean-Luc', 'J. R. R. Tolkien', 'J.R.', 'Martin King Jr.', 'Анна Иванова', 'สมชาย ใจดี', '李小龙', 'Ana & Ben', 'Ann-Marie (Annie)'];
  for (const name of names) {
    const m = await inviteFrom(name);
    const sentence = `${name} invites you to a meeting.`;
    assertEquals(m.subject, sentence.slice(0, -1));
    assertEquals(m.line, sentence);
    assertEquals(m.paragraph.replace(/&amp;/g, '&'), sentence);
  }
});

Deno.test("email: a host's name with nothing readable in it is Someone", async () => {
  for (const host of ['', '   ', '\r\n', '\u200B', '\u202E\u2066', '\u0085']) {
    const m = await inviteFrom(host);
    assertEquals(m.subject, 'Someone invites you to a meeting');
    for (const part of [m.preheader, m.paragraph, m.line]) assertEquals(part, 'Someone invites you to a meeting.');
  }
});

Deno.test('send: the typed name the server answers reaches the email; none, blank or an older server sends null', async () => {
  const sentWith = async (title?: string | null) => {
    const { handler, calls } = setup({ prepare: { data: { outcome: 'send', host_name: 'Hanna', ...(title === undefined ? {} : { title }) }, error: null } });
    // What the browser claims is never read.
    assertEquals((await handler(post(sendBody({ title: 'Forged', meetingName: 'Forged' })))).status, 200);
    return calls.send[0].meetingName;
  };
  assertEquals(await sentWith('Product demo'), 'Product demo');
  assertEquals(await sentWith(null), null);
  assertEquals(await sentWith('  '), null);
  assertEquals(await sentWith(), null);
});

Deno.test('send: the call state of this meeting, read by the server, reaches the email', async () => {
  for (const live of [true, false]) {
    const asked: string[] = [];
    const { handler, calls } = setup({ isCallLive: (id) => (asked.push(id), Promise.resolve(live)) });
    // What the browser claims is never read.
    await handler(post(sendBody({ live: !live })));
    assertEquals(asked, [CONV]);
    assertEquals(calls.send[0].live, live);
  }
});

Deno.test('send: an unreadable call state still sends, in the neutral form', async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { handler, calls } = setup({ isCallLive: () => Promise.reject(new Error('boom')) });
    assertEquals((await handler(post(sendBody()))).status, 200);
    assertEquals(calls.send[0].live, false);
    assertEquals(calls.forget.length, 0);
  } finally {
    console.error = orig;
  }
});

Deno.test('send: a skipped invite never reads the call state, and answers like a sent one', async () => {
  let asked = 0;
  const { handler } = setup({ prepare: { data: { outcome: 'skip' }, error: null }, isCallLive: () => (asked++, Promise.resolve(true)) });
  assertEquals(await json(await handler(post(sendBody()))), { ok: true });
  assertEquals(asked, 0);
});
