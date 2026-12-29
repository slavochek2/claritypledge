// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/call-push/
//
// P1738 Part B. Every refusal sits next to the same request succeeding (the control), so a handler that refuses
// everything cannot pass, and one that sends everything cannot either.
import { assert, assertEquals, assertFalse, assertMatch } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { base64url, handlePush, nameGiven, photoUrl, STOP_TTL_SECONDS, type PushDeps, type SendOutcome } from './handler.ts';

const SECRET = 'x'.repeat(40);
const CALL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CALLEE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type Sent = { token: string; data: Record<string, string>; ttl: number };

function fakes(opts: { ringRow?: unknown; stopRow?: unknown; outcome?: (t: string) => SendOutcome } = {}) {
  const sent: Sent[] = [];
  const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
  const logs: string[] = [];
  const deps: PushDeps = {
    config: { secret: SECRET },
    rpc: (fn, args) => {
      rpcs.push({ fn, args });
      if (fn === 'chat_call_push_ring') return Promise.resolve(opts.ringRow ?? null);
      if (fn === 'chat_call_push_stop') return Promise.resolve(opts.stopRow ?? null);
      return Promise.resolve(null);
    },
    send: (token, data, ttl) => {
      sent.push({ token, data, ttl });
      return Promise.resolve(opts.outcome ? opts.outcome(token) : 'sent');
    },
    randomBytes: () => new Uint8Array(32).fill(7),
    sha256: (t) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then((b) => new Uint8Array(b)),
    log: (l) => logs.push(l),
  };
  return { deps, sent, rpcs, logs };
}

const post = (body: unknown, secret: string | null = SECRET) =>
  new Request('http://x/call-push', {
    method: 'POST',
    headers: secret === null ? {} : { 'x-push-secret': secret },
    body: JSON.stringify(body),
  });

const RING = {
  call_id: CALL, conversation_id: CONV, callee: CALLEE, caller_name: '  Ana   Lima ', caller_photo: 'https://lh3.googleusercontent.com/a/x',
  video: false, ring_until: '2026-12-08T10:00:45Z', server_now: '2026-12-08T10:00:00Z', tokens: ['tokA', 'tokB'],
};

Deno.test('the secret: wrong or missing is 401, the right one rings (control)', async () => {
  for (const s of [null, 'nope', SECRET.slice(1)]) {
    const f = fakes({ ringRow: RING });
    assertEquals((await handlePush(post({ kind: 'ring', call: CALL }, s), f.deps)).status, 401);
    assertEquals(f.sent.length, 0);
  }
  const ok = fakes({ ringRow: RING });
  assertEquals((await handlePush(post({ kind: 'ring', call: CALL }), ok.deps)).status, 200);
  assertEquals(ok.sent.length, 2);
});

Deno.test('unconfigured is 503 and sends nothing', async () => {
  const f = fakes({ ringRow: RING });
  f.deps.config = null;
  assertEquals((await handlePush(post({ kind: 'ring', call: CALL }), f.deps)).status, 503);
  assertEquals(f.sent.length, 0);
});

Deno.test('a bad body is 400: unknown kind, a non-uuid call, not JSON, GET', async () => {
  const f = fakes({ ringRow: RING });
  assertEquals((await handlePush(post({ kind: 'cancel', call: CALL }), f.deps)).status, 400);
  assertEquals((await handlePush(post({ kind: 'ring', call: 'x' }), f.deps)).status, 400);
  assertEquals((await handlePush(new Request('http://x', { method: 'POST', headers: { 'x-push-secret': SECRET }, body: '{' }), f.deps)).status, 400);
  assertEquals((await handlePush(new Request('http://x'), f.deps)).status, 405);
  assertEquals(f.sent.length, 0);
});

Deno.test('ring: one message per live phone, with the token, deadline and display fields; only the hash reaches the database', async () => {
  const f = fakes({ ringRow: RING });
  await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(f.sent.map((s) => s.token), ['tokA', 'tokB']);
  const d = f.sent[0].data;
  assertEquals(d.type, 'ring');
  assertEquals(d.call, CALL);
  assertEquals(d.conv, CONV);
  assertEquals(d.for, CALLEE);
  assertEquals(d.caller, 'Ana Lima');
  assertEquals(d.photo, 'https://lh3.googleusercontent.com/a/x');
  assertEquals(d.video, '0');
  assertEquals(Number(d.until) - Number(d.now), 45_000);
  assertEquals(f.sent[0].ttl, 45);
  const ringToken = base64url(new Uint8Array(32).fill(7));
  assertEquals(d.token, ringToken);
  assertMatch(d.token, /^[A-Za-z0-9_-]{43}$/);
  // The database gets the hash, never the token.
  const args = f.rpcs.find((r) => r.fn === 'chat_call_push_ring')!.args;
  assertMatch(String(args.p_token_hash), /^\\x[0-9a-f]{64}$/);
  assertFalse(JSON.stringify(f.rpcs).includes(ringToken));
  // Logs carry counts only: no token, no ring token, no person.
  assertFalse(f.logs.join('\n').includes('tokA'));
  assertFalse(f.logs.join('\n').includes(ringToken));
  assertFalse(f.logs.join('\n').includes(CALLEE));
});

Deno.test('ring: no row (ended, answered, not direct, already rung) sends nothing, and says skipped', async () => {
  const f = fakes({ ringRow: null });
  const res = await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).skipped, true);
  assertEquals(f.sent.length, 0);
});

Deno.test('ring: an unregistered token is dropped, a failed one is kept, the other phones still ring', async () => {
  const f = fakes({ ringRow: { ...RING, tokens: ['dead', 'flaky', 'good'] }, outcome: (t) => (t === 'dead' ? 'unregistered' : t === 'flaky' ? 'failed' : 'sent') });
  const res = await handlePush(post({ kind: 'ring', call: CALL }), f.deps);
  assertEquals(res.status, 200);
  assertEquals(f.sent.length, 3);
  const drops = f.rpcs.filter((r) => r.fn === 'chat_call_push_drop').map((r) => r.args.p_token);
  assertEquals(drops, ['dead']);
});

Deno.test('stop: the reason passes through for answered and declined, anything else is missed; long life', async () => {
  for (const [reason, want] of [['answered', 'answered'], ['declined', 'declined'], ['missed', 'missed'], ['cancelled', 'missed'], ['x', 'missed']]) {
    const f = fakes({ stopRow: { call_id: CALL, conversation_id: CONV, callee: CALLEE, caller_name: 'Ana', reason, tokens: ['t1'] } });
    await handlePush(post({ kind: 'stop', call: CALL }), f.deps);
    assertEquals(f.sent[0].data.type, 'stop');
    assertEquals(f.sent[0].data.reason, want);
    assertEquals(f.sent[0].ttl, STOP_TTL_SECONDS);
    assertFalse('token' in f.sent[0].data);
  }
});

Deno.test('a database failure is 500 and logs only the error type', async () => {
  const f = fakes();
  f.deps.rpc = () => Promise.reject(Object.assign(new Error('secret-bearing message ' + CALLEE), { name: 'rpc_x' }));
  assertEquals((await handlePush(post({ kind: 'ring', call: CALL }), f.deps)).status, 500);
  assertFalse(f.logs.join('').includes(CALLEE));
  assert(f.logs.join('').includes('rpc_x'));
});

Deno.test('display helpers: names are capped, and empty when there is none; photos only https', () => {
  assertEquals(nameGiven(null), '');
  assertEquals(nameGiven('a'.repeat(80)).length, 60);
  assertEquals(photoUrl('http://x/a.png'), '');
  assertEquals(photoUrl('javascript:alert(1)'), '');
  assertEquals(photoUrl('https://u:p@x/a.png'), '');
  assertEquals(photoUrl('https://x/a.png'), '');
  assertEquals(photoUrl('https://evil.example/a.png'), '');
  assertEquals(photoUrl('https://lh3.googleusercontent.com.evil.example/a'), '');
  assertEquals(photoUrl('https://lh3.googleusercontent.com/a/x'), 'https://lh3.googleusercontent.com/a/x');
  // Only this project's avatars bucket, the public media bucket and Google sign-in (security review).
  const own = 'https://abc.supabase.co';
  assertEquals(photoUrl(`${own}/storage/v1/object/public/avatars/u.png`, own), `${own}/storage/v1/object/public/avatars/u.png`);
  assertEquals(photoUrl('https://other.supabase.co/storage/v1/object/public/avatars/u.png', own), '');
  assertEquals(photoUrl(`${own}/storage/v1/object/public/banners/u.png`, own), '');
  assertEquals(photoUrl(`${own}/storage/v1/object/public/avatars/u.png`), '');
  assertEquals(photoUrl('https://storage.googleapis.com/claritypledge-story-images/a.png'), 'https://storage.googleapis.com/claritypledge-story-images/a.png');
  assertEquals(photoUrl('https://storage.googleapis.com/someone-elses-bucket/a.png'), '');
  assertEquals(photoUrl('https://sites.googleusercontent.com/a.png'), '');
  // Dot segments, plain or percent-encoded, are resolved before the bucket check (security review round 2).
  assertEquals(photoUrl('https://storage.googleapis.com/claritypledge-story-images/../attacker/x.png'), '');
  assertEquals(photoUrl('https://storage.googleapis.com/claritypledge-story-images/%2e%2e/attacker/x.png'), '');
});
