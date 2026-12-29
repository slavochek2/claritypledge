// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/call-push/
//
// P1812: browser pushes from call-push. Each refusal sits next to the same request succeeding (the control).
import { assert, assertEquals, assertFalse, assertMatch } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { base64url, handlePush, messageCopy, ring, stop, STOP_TTL_SECONDS, type PushDeps, type SendOutcome, type WebDevice, type WebSendOpts } from './handler.ts';
import { fill, languagesOf, PUSH_ENGLISH, pushWords } from '../_shared/push-words.ts';
import { PUSH_TRANSLATIONS } from '../_shared/push-words.generated.ts';
import { makeFcm } from './fcm.ts';
import { CLAIM_SIZE, messages } from './web.ts';

const SECRET = 'x'.repeat(40);
const CALL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONV2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CALLEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const dev = (n: string): WebDevice => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: 'P' + n, auth: 'A' + n });

type WebSent = { device: WebDevice; payload: Record<string, unknown>; opts: WebSendOpts };

function fakes(opts: {
  ringRow?: unknown; stopRow?: unknown; languages?: unknown; claim?: unknown; web?: 'none' | 'ok';
  webOutcome?: (d: WebDevice) => SendOutcome | 'throw'; phoneOutcome?: (t: string) => SendOutcome;
} = {}) {
  const phones: { token: string; data: Record<string, string> }[] = [];
  const webSent: WebSent[] = [];
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const logs: string[] = [];
  const deps: PushDeps = {
    config: { secret: SECRET },
    rpc: (fn, args) => {
      rpcs.push({ fn, args });
      if (fn === 'chat_call_push_ring') return Promise.resolve(opts.ringRow ?? null);
      if (fn === 'chat_call_push_stop') return Promise.resolve(opts.stopRow ?? null);
      if (fn === 'message_push_claim') return Promise.resolve(opts.claim ?? []);
      if (fn === 'languages_of') return opts.languages === 'broken' ? Promise.reject(new Error('rpc')) : Promise.resolve(opts.languages ?? {});
      return Promise.resolve(null);
    },
    send: (token, data) => {
      phones.push({ token, data });
      return Promise.resolve(opts.phoneOutcome ? opts.phoneOutcome(token) : 'sent');
    },
    web: opts.web === 'none' ? null : {
      send: (device, payload, o) => {
        webSent.push({ device, payload: payload as Record<string, unknown>, opts: o });
        const out = opts.webOutcome ? opts.webOutcome(device) : 'sent';
        return out === 'throw' ? Promise.reject(new Error('boom ' + device.endpoint)) : Promise.resolve(out);
      },
    },
    randomBytes: () => new Uint8Array(32).fill(7),
    sha256: (t) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then((b) => new Uint8Array(b)),
    log: (l) => logs.push(l),
  };
  return { deps, phones, webSent, rpcs, logs };
}

const post = (body: unknown) =>
  new Request('http://x/call-push', { method: 'POST', headers: { 'x-push-secret': SECRET }, body: JSON.stringify(body) });

const RING = {
  call_id: CALL, conversation_id: CONV, callee: CALLEE, caller_name: ' Ana  Lima ', caller_photo: null, video: false,
  ring_until: '2026-12-08T10:00:45Z', server_now: '2026-12-08T10:00:00Z', tokens: ['tokA'], web: [dev('1'), dev('2')],
};
const STOP = (reason: string, extra: Record<string, unknown> = {}) =>
  ({ call_id: CALL, conversation_id: CONV, callee: CALLEE, caller_name: 'Ana', reason, tokens: ['tokA'], web: [dev('1')], ...extra });
const ITEM = (o: Record<string, unknown> = {}) => ({
  conversation_id: CONV, conversation_kind: 'dm', conversation_title: null, event_title: null, author_id: CALLEE, author_name: 'Ana Lima',
  body: 'See you at 9', forward_body: null, attachment_kind: null, is_voice: false, recipient_wrote_here: true, count: 1, web: [dev('1')], ...o,
});

Deno.test('ring: browsers get the payload, with the call as topic and the ring ttl; the phones still ring', async () => {
  const f = fakes({ ringRow: RING });
  const res = await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(res.status, 200);
  assertEquals(f.phones.length, 1);
  assertEquals(f.webSent.length, 2);
  const w = f.webSent[0];
  assertEquals(w.payload, { type: 'ring', call: CALL, conv: CONV, title: 'Ana Lima is calling you', body: 'Open ClarityPledge to answer', url: `/chats/c/${CONV}` });
  assertEquals(w.opts, { ttlSeconds: 45, urgency: 'high', topic: CALL.replace(/-/g, '') });
});

Deno.test('ring: the lock-screen ring token is in no browser payload (control: the phone has it)', async () => {
  const f = fakes({ ringRow: RING });
  await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  const ringToken = base64url(new Uint8Array(32).fill(7));
  assertEquals(f.phones[0].data.token, ringToken);
  assertFalse(JSON.stringify(f.webSent).includes(ringToken));
  assertFalse('token' in f.webSent[0].payload);
  assertFalse('for' in f.webSent[0].payload);
});

Deno.test('ring: web null means exactly today: no browser send, same response shape, a web column is ignored', async () => {
  const f = fakes({ ringRow: RING, web: 'none' });
  const res = await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(await res.json(), { ok: true, phones: 1, sent: 1 });
  assertEquals(f.webSent.length, 0);
  // an old database has no web column: the phones ring and nothing breaks
  const old = fakes({ ringRow: { ...RING, web: undefined } });
  const res2 = await handlePush(post({ kind: 'ring', call: CALL }), old.deps);
  assertEquals(await res2.json(), { ok: true, phones: 1, sent: 1 });
  assertEquals(old.webSent.length, 0);
});

Deno.test('ring: a throwing browser sender does not stop the phones; an unregistered browser is dropped by its endpoint', async () => {
  const f = fakes({
    ringRow: { ...RING, tokens: ['tokA', 'tokB'] },
    webOutcome: (d) => (d.endpoint.endsWith('/1') ? 'throw' : 'unregistered'),
  });
  const res = await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(res.status, 200);
  assertEquals(f.phones.map((p) => p.token), ['tokA', 'tokB']);
  const drops = f.rpcs.filter((r) => r.fn === 'web_push_drop').map((r) => r.args.p_endpoints);
  assertEquals(drops, [[dev('2').endpoint]]);
  // logs: counts only
  const log = f.logs.join('\n');
  assertFalse(log.includes('fcm.googleapis.com'));
  assertFalse(log.includes('boom'));
  assertMatch(log, /webFailed=1 webDropped=1/);
});

Deno.test('ring: a slow browser does not delay the phone', async () => {
  const f = fakes({ ringRow: RING });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  f.deps.web = { send: async () => { await gate; return 'sent'; } };
  const pending = handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  await new Promise((r) => setTimeout(r, 20));
  assertEquals(f.phones.length, 1); // the phone went out while the browsers are still waiting
  release();
  assertEquals((await pending).status, 200);
});

Deno.test('stop: titles per reason, topic and ttl; unnamed overrides all three', async () => {
  const want: Record<string, [string, string]> = {
    missed: ['Missed call from Ana', 'missed'],
    answered: ['Answered on another device', 'answered'],
    declined: ['Call declined', 'declined'],
  };
  for (const [reason, [title, r]] of Object.entries(want)) {
    const f = fakes({ stopRow: STOP(reason) });
    await handlePush(post({ kind: 'stop', call: CALL }), f.deps);
    assertEquals(f.webSent[0].payload, { type: 'stop', call: CALL, conv: CONV, reason: r, title, body: '', url: `/chats/c/${CONV}` });
    assertEquals(f.webSent[0].opts, { ttlSeconds: STOP_TTL_SECONDS, urgency: 'high', topic: CALL.replace(/-/g, '') });
    // control: an unnamed ending says nothing of the caller whatever the reason
    const u = fakes({ stopRow: STOP(reason, { web_unnamed: true }) });
    await handlePush(post({ kind: 'stop', call: CALL }), u.deps);
    assertEquals(u.webSent[0].payload.title, 'Call ended');
    assertEquals(u.webSent[0].payload.reason, 'ended');
    assertFalse(JSON.stringify(u.webSent[0].payload).includes('Ana'));
    // the phones are untouched by the flag
    assertEquals(u.phones[0].data.caller, 'Ana');
  }
});

Deno.test('stop: web null sends nothing to browsers', async () => {
  const f = fakes({ stopRow: STOP('missed'), web: 'none' });
  assertEquals((await handlePush(post({ kind: 'stop', call: CALL }), f.deps)).status, 200);
  assertEquals(f.webSent.length, 0);
  assertEquals(f.phones.length, 1);
});

Deno.test('messages: web null means 503 and NO claim (the claim marks messages pushed); with a sender it claims', async () => {
  const off = fakes({ web: 'none', claim: [ITEM()] });
  const res = await handlePush(post({ kind: 'messages' }), off.deps);
  assertEquals(res.status, 503);
  assertEquals((await res.json()).error, 'web_not_configured');
  assertEquals(off.rpcs.length, 0);
  const on = fakes({ claim: [ITEM()] });
  assertEquals((await handlePush(post({ kind: 'messages' }), on.deps)).status, 200);
  assertEquals(on.rpcs[0], { fn: 'message_push_claim', args: { p_limit: 10 } });
  assertEquals(on.webSent.length, 1);
});

Deno.test('messages: the secret is still required, and ring and stop still need a call id', async () => {
  const f = fakes({ claim: [ITEM()] });
  const bad = new Request('http://x', { method: 'POST', headers: { 'x-push-secret': 'no' }, body: '{"kind":"messages"}' });
  assertEquals((await handlePush(bad, f.deps)).status, 401);
  assertEquals(f.rpcs.length, 0);
  assertEquals((await handlePush(post({ kind: 'ring' }), f.deps)).status, 400);
  assertEquals((await handlePush(post({ kind: 'bogus' }), f.deps)).status, 400);
});

Deno.test('messages: direct chat shows the sender, first contact hides the text, count appends', async () => {
  const f = fakes({ claim: [
    ITEM({ conversation_id: CONV }),
    ITEM({ conversation_id: CONV2, recipient_wrote_here: false, count: 3 }),
  ] });
  await handlePush(post({ kind: 'messages' }), f.deps);
  const [a, b] = f.webSent;
  assertEquals(a.payload, { type: 'message', conv: CONV, title: 'Ana Lima', body: 'See you at 9', url: `/chats/c/${CONV}` });
  assertEquals(a.opts, { ttlSeconds: 600, urgency: 'high', topic: CONV.replace(/-/g, '') });
  assertEquals(b.payload.body, 'Sent you a first message (+2 more)');
  assertFalse(JSON.stringify(b.payload).includes('See you at 9'));
});

Deno.test('messageCopy: group and event titles, fallbacks, brand-like names, defanged links', () => {
  const base = { conversation_id: CONV, trigger: 'direct', dm_other_name: null, author_id: 'u', forward_body: null, attachment_kind: null, is_voice: false, recipient_wrote_here: true, body: 'hi', conversation_title: null, event_title: null };
  assertEquals(messageCopy({ ...base, conversation_kind: 'group', conversation_title: 'Book club', author_name: 'Ana' }, 1).title, 'Ana · Book club');
  assertEquals(messageCopy({ ...base, conversation_kind: 'group', author_name: 'Ana' }, 1).title, 'Ana · your group');
  assertEquals(messageCopy({ ...base, conversation_kind: 'event', event_title: 'Sunday hike', author_name: 'Ana' }, 1).title, 'Ana · Sunday hike');
  assertEquals(messageCopy({ ...base, conversation_kind: 'event', author_name: 'Ana' }, 1).title, 'Ana · your event');
  assertEquals(messageCopy({ ...base, conversation_kind: 'dm', author_name: 'ClarityPledge' }, 1).title, 'A member');
  assertEquals(messageCopy({ ...base, conversation_kind: 'dm', author_name: 'Ana', body: 'see https://evil.com/x' }, 1).body, 'see evil[.]com/x');
  assertEquals(messageCopy({ ...base, conversation_kind: 'dm', author_name: 'Ana', is_voice: true, body: null }, 2).body, 'Voice message (+1 more)');
  assert(PUSH_ENGLISH.ringBody.length > 0);
});

Deno.test('messages: twenty at a time, an unregistered browser is dropped, a bad conversation id is skipped, the log has counts only', async () => {
  const many = Array.from({ length: 25 }, (_, i) => dev(String(i)));
  const f = fakes({ claim: [ITEM({ web: many }), ITEM({ conversation_id: 'not-a-uuid' }), ITEM({ web: [] })] });
  let inFlight = 0;
  let peak = 0;
  f.deps.web = {
    send: async (d) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return d.endpoint.endsWith('/3') ? 'unregistered' : 'sent';
    },
  };
  const res = await handlePush(post({ kind: 'messages' }), f.deps);
  assertEquals(await res.json(), { ok: true, items: 1, devices: 25, sent: 24 });
  assertEquals(peak, 20);
  assertEquals(f.rpcs.filter((r) => r.fn === 'web_push_drop').map((r) => r.args.p_endpoints), [[dev('3').endpoint]]);
  assertEquals(f.logs, ['call-push messages: items=1 devices=25 sent=24 failed=0 dropped=1']);
});

Deno.test('messages: a throwing sender is counted as failed; a database failure is 500 with the error type only', async () => {
  const f = fakes({ claim: [ITEM()], webOutcome: () => 'throw' });
  assertEquals((await handlePush(post({ kind: 'messages' }), f.deps)).status, 200);
  assertMatch(f.logs.join(''), /failed=1/);
  const g = fakes();
  g.deps.rpc = () => Promise.reject(Object.assign(new Error('has ' + CALLEE), { name: 'rpc_message_push_claim_x' }));
  assertEquals((await handlePush(post({ kind: 'messages' }), g.deps)).status, 500);
  assertFalse(g.logs.join('').includes(CALLEE));
  assert(g.logs.join('').includes('rpc_message_push_claim_x'));
});

Deno.test('a caller named like the product is shown as a member in browser pushes, an ordinary name as itself (control)', async () => {
  for (const [caller, shown] of [['Clarity Pledge', 'A member'], ['ClarityPledge', 'A member'], ['Ana Lima', 'Ana Lima']]) {
    const titles: string[] = [];
    const row = {
      call_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', conversation_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', callee: 'b',
      caller_name: caller, caller_photo: null, video: false, reason: 'missed', tokens: [],
      ring_until: '2026-12-08T10:00:45Z', server_now: '2026-12-08T10:00:00Z',
      web: [{ endpoint: 'https://fcm.googleapis.com/fcm/send/abcdefgh', p256dh: 'p', auth: 'a' }],
    };
    const deps: PushDeps = {
      config: { secret: 'x'.repeat(40) },
      web: { send: (_d, payload) => { titles.push((payload as { title: string }).title); return Promise.resolve('sent'); } },
      rpc: () => Promise.resolve(row),
      send: () => Promise.resolve('sent'),
      randomBytes: () => new Uint8Array(32),
      sha256: () => Promise.resolve(new Uint8Array(32)),
      log: () => {},
    };
    await ring(deps, row.call_id);
    await stop(deps, row.call_id);
    assertEquals(titles, [`${shown} is calling you`, `Missed call from ${shown}`]);
  }
});

Deno.test('messages: a run claims again while claims come back full, stops on a short one, and starts no claim after 20 seconds', async () => {
  const full = Array.from({ length: CLAIM_SIZE }, () => ITEM());
  const run = async (answers: unknown[][], clock: () => number) => {
    const f = fakes();
    let n = 0;
    f.deps.rpc = (fn) => Promise.resolve(fn === 'message_push_claim' ? answers[n++] ?? [] : null);
    const out = await messages(f.deps, clock);
    return { claims: n, out };
  };
  const still = await run([full, full, [ITEM()], full], () => 0);
  assertEquals(still, { claims: 3, out: { items: 21, devices: 21, sent: 21 } });
  let t = 0;
  const slow = await run([full, full, full, full], () => (t += 15_000)); // 15 s after the first claim, 30 s after the second
  assertEquals(slow.claims, 2);
});

Deno.test('messages: many dead addresses cost one delete request', async () => {
  const f = fakes({ claim: [ITEM({ web: [dev('1'), dev('2')] }), ITEM({ conversation_id: CONV2, web: [dev('3')] })], webOutcome: () => 'unregistered' });
  await handlePush(post({ kind: 'messages' }), f.deps);
  const drops = f.rpcs.filter((r) => r.fn === 'web_push_drop');
  assertEquals(drops.length, 1);
  assertEquals(drops[0].args.p_endpoints, [dev('1').endpoint, dev('2').endpoint, dev('3').endpoint]);
});

Deno.test('messages: keys that are not a pair claim nothing (control: a pair claims)', async () => {
  for (const [ok, status, claims] of [[false, 503, 0], [true, 200, 1]] as const) {
    const f = fakes({ claim: [ITEM()] });
    f.deps.web!.ready = () => Promise.resolve(ok);
    assertEquals((await handlePush(post({ kind: 'messages' }), f.deps)).status, status);
    assertEquals(f.rpcs.filter((r) => r.fn === 'message_push_claim').length, claims);
  }
});

// ── P1930: the Android app's phones ──

Deno.test('messages: phones get the same words, the account and no address; a claim without phones sends none (control)', async () => {
  const f = fakes({ claim: [ITEM({ for: CALLEE, phones: ['tokA', 'tokB'], web: [dev('1')] }), ITEM({ conversation_id: CONV2, for: CALLEE })] });
  const res = await handlePush(post({ kind: 'messages' }), f.deps);
  assertEquals(f.phones.map((p) => p.token), ['tokA', 'tokB']);
  assertEquals(f.phones[0].data, { type: 'message', conv: CONV, for: CALLEE, title: 'Ana Lima', body: 'See you at 9' });
  assertEquals((await res.json()).devices, 2 + f.webSent.length);
});

Deno.test('messages: a phone never gets the text of a first message, nor anything when the claim names no account', async () => {
  const f = fakes({ claim: [ITEM({ for: CALLEE, phones: ['tokA'], recipient_wrote_here: false }), ITEM({ phones: ['tokB'] }), ITEM({ for: 'x', phones: ['tokC'] })] });
  await handlePush(post({ kind: 'messages' }), f.deps);
  assertEquals(f.phones.map((p) => [p.token, p.data.body]), [['tokA', 'Sent you a first message']]);
});

Deno.test('messages: a person with only the app is served; phones Google no longer knows are dropped in one request; a throwing send is a failure', async () => {
  const f = fakes({ claim: [ITEM({ for: CALLEE, phones: ['gone', 'bad', 'ok', 'gone2'], web: [] })], phoneOutcome: (t) => {
    if (t === 'bad') throw new Error('boom');
    return t.startsWith('gone') ? 'unregistered' : 'sent';
  } });
  const res = await handlePush(post({ kind: 'messages' }), f.deps);
  assertEquals(await res.json(), { ok: true, items: 1, devices: 4, sent: 1 });
  assertEquals(f.rpcs.filter((r) => r.fn.includes('drop')), [{ fn: 'message_push_drop_phones', args: { p_tokens: ['gone', 'gone2'] } }]);
  assertEquals(f.logs, ['call-push messages: items=1 devices=4 sent=1 failed=1 dropped=2']);
});

Deno.test('messages: phones go twenty at a time, and many first sends share one Google token', async () => {
  const f = fakes({ claim: [ITEM({ for: CALLEE, phones: Array.from({ length: 25 }, (_, i) => 't' + i), web: [] })] });
  const key = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key.privateKey));
  const pem = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + '\n' + btoa(String.fromCharCode(...der)) + '\n' + ['-----END', 'PRIVATE KEY-----'].join(' ');
  let mints = 0;
  let inFlight = 0;
  let peak = 0;
  const google = (async (url: string | URL | Request) => {
    if (String(url).includes('oauth2')) {
      mints++;
      return new Response(JSON.stringify({ access_token: 'a', expires_in: 3600 }));
    }
    peak = Math.max(peak, ++inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
    return new Response('{}');
  }) as typeof fetch;
  f.deps.send = makeFcm({ project_id: 'p', client_email: 'e', private_key: pem }, google).send;
  const res = await handlePush(post({ kind: 'messages' }), f.deps);
  assertEquals((await res.json()).sent, 25);
  assertEquals([mints, peak], [1, 20]);
});

// ── P1945: the reader's language ─────────────────────────────────────────────

/** A made-up language, so the test does not depend on a translation. `answeredTitle` has none on purpose. */
async function withLanguage(run: () => Promise<void>) {
  PUSH_TRANSLATIONS.zz = { ringTitle: 'ZZ {name}!', ringBody: 'zz open', missedTitle: 'zz missed {name}', member: 'zz member', someone: 'zz nobody', voice: 'zz voice', more: '{words} zz{n}' };
  try {
    await run();
  } finally {
    delete PUSH_TRANSLATIONS.zz;
  }
}

Deno.test('ring and stop: the words are in the language of the person called; phones get data, not words', () => withLanguage(async () => {
  const f = fakes({ ringRow: RING, stopRow: STOP('missed'), languages: { [CALLEE]: 'zz' } });
  await ring(f.deps, CALL);
  await stop(f.deps, CALL);
  assertEquals(f.webSent.map((w) => w.payload.title), ['ZZ Ana Lima!', 'ZZ Ana Lima!', 'zz missed Ana']);
  assertEquals(f.webSent[0].payload.body, 'zz open');
  assertEquals(f.phones[0].data.caller, 'Ana Lima');
  const nobody = fakes({ ringRow: { ...RING, caller_name: null }, languages: { [CALLEE]: 'zz' } });
  await ring(nobody.deps, CALL);
  assertEquals(nobody.webSent[0].payload.title, 'ZZ zz nobody!');
  const brand = fakes({ ringRow: { ...RING, caller_name: 'Clarity Pledge' }, languages: { [CALLEE]: 'zz' } });
  await ring(brand.deps, CALL);
  assertEquals(brand.webSent[0].payload.title, 'ZZ zz member!');
}));

Deno.test('a member who uses the app in Thai is called in Thai, with the real translations', async () => {
  const f = fakes({ ringRow: RING, stopRow: STOP('missed'), languages: { [CALLEE]: 'th' } });
  await ring(f.deps, CALL);
  await stop(f.deps, CALL);
  const words = f.webSent.map((w) => `${w.payload.title} ${w.payload.body ?? ''}`.replace(/Ana Lima|Ana|ClarityPledge/g, ''));
  assertEquals(words.length, 3); // two browsers ring, one hears it was missed
  assertEquals(words.map((w) => /\p{Script=Thai}/u.test(w) && !/[a-z]/i.test(w)), words.map(() => true), words.join(' | '));
});

Deno.test('a word without a translation, a language we do not have, and a failed look-up read as English', () => withLanguage(async () => {
  for (const [languages, reason, title] of [[{ [CALLEE]: 'zz' }, 'answered', PUSH_ENGLISH.answeredTitle], [{ [CALLEE]: 'constructor' }, 'missed', 'Missed call from Ana'], ['broken', 'missed', 'Missed call from Ana'], [null, 'missed', 'Missed call from Ana']] as const) {
    const f = fakes({ stopRow: STOP(reason), languages });
    assertEquals((await stop(f.deps, CALL))?.webSent, 1);
    assertEquals(f.webSent[0].payload.title, title);
  }
}));

Deno.test('no browser to tell: the language is not asked for', async () => {
  const f = fakes({ ringRow: { ...RING, web: [] } });
  await ring(f.deps, CALL);
  assertEquals(f.rpcs.map((r) => r.fn), ['chat_call_push_ring']);
});

Deno.test('messages: each person reads their own language, asked for once a claim', () => withLanguage(async () => {
  const f = fakes({ languages: { [CALLEE]: 'zz' }, claim: [ITEM({ for: CALLEE, is_voice: true, count: 3, phones: ['tokA'] }), ITEM({ for: CONV2, is_voice: true, count: 3 })] });
  await messages(f.deps);
  assertEquals(f.webSent.map((w) => w.payload.body), ['zz voice zz2', 'Voice message (+2 more)']);
  assertEquals(f.phones[0].data.body, 'zz voice zz2');
  assertEquals(f.rpcs.filter((r) => r.fn === 'languages_of').map((r) => r.args), [{ p_ids: [CALLEE, CONV2] }]);
}));

Deno.test('a name or a message that reads like a placeholder stays as written', () => {
  assertEquals(fill('{words} (+{n} more)', { words: 'say {n}', n: 2 }), 'say {n} (+2 more)');
  assertEquals(pushWords(null), PUSH_ENGLISH);
});

Deno.test('the language is asked for a moment only: a slow or failing answer gives English, never a late ring', async () => {
  let late: ReturnType<typeof setTimeout> | undefined;
  const slow = () => new Promise((done) => { late = setTimeout(() => done({ [CALLEE]: 'de' }), 5000); });
  assertEquals(await languagesOf(slow, [CALLEE], 20), {});
  clearTimeout(late);
  assertEquals(await languagesOf(() => Promise.reject(new Error('down')), [CALLEE], 20), {});
  assertEquals(await languagesOf(() => Promise.resolve({ [CALLEE]: 'de' }), [CALLEE], 20), { [CALLEE]: 'de' }); // the control
});
