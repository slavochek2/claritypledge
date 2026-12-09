// Deno test, LIVE against the TEST project:
//   set -a; . ./.env.test.local; set +a
//   SUPABASE_URL=$VITE_SUPABASE_URL SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY deno test --config supabase/functions/deno.json --allow-env --allow-net supabase/functions/demo-login/p1762-demo-login.test.ts
// Skips when the TEST keys are absent.
//
// P1762: runs the real handler against the real database, limiter and sign-in system. Each test sends from
// its own random address, so every limit starts empty. The demo switch is global on TEST: the tests turn it
// on for themselves and always turn it off again.
import { assert, assertEquals, assertNotEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DEMO_IP_LIMIT, createHandler, keyedHash, type DemoLoginDeps, type Session } from './handler.ts';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const LIVE = !!URL_ && !!SERVICE && !!ANON;
const live = { ignore: !LIVE, sanitizeOps: false, sanitizeResources: false };
const KEY = crypto.randomUUID();
const ORIGIN = 'https://app-test.claritypledge.com';
const randomIp = () => `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 250) + 1).join('.')}`;
const admin = (): SupabaseClient => createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

// noKey: the secret is missing on the server. (A default parameter would turn `undefined` back into KEY.)
function deps(db: SupabaseClient, noKey = false): DemoLoginDeps {
  return {
    db, ipHashSecret: 'p1762-test-salt', demoKey: noKey ? undefined : KEY,
    currentEmail: async (id) => (await db.auth.admin.getUserById(id)).data.user?.email ?? null,
    makeToken: async (email) => (await db.auth.admin.generateLink({ type: 'magiclink', email })).data?.properties?.hashed_token ?? null,
    redeem: async (h) => {
      const c = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data } = await c.auth.verifyOtp({ token_hash: h, type: 'magiclink' });
      return data.session ? { ...data.session, user: { id: data.session.user.id } } : null;
    },
    signOut: async (t) => { await db.auth.admin.signOut(t, 'global'); },
  };
}

function ask(email: string, password: string, ip = randomIp(), origin = ORIGIN): Request {
  return new Request('http://x/demo-login', {
    method: 'POST', headers: { Origin: origin, 'x-forwarded-for': ip, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

/** One listed demo account with its own password; removed again afterwards. */
async function withDemo(fn: (a: { db: SupabaseClient; id: string; email: string; password: string }) => Promise<void>) {
  const db = admin();
  const email = `p1762-${crypto.randomUUID().slice(0, 8)}@demo.claritypledge.com`;
  const password = crypto.randomUUID() + crypto.randomUUID();
  const made = await db.auth.admin.createUser({ email, email_confirm: true });
  const id = made.data.user!.id;
  try {
    assertEquals((await db.from('profiles').insert({ id, name: 'P1762 Demo', email, slug: `p1762-${id.slice(0, 8)}` })).error, null);
    assertEquals((await db.from('demo_accounts').insert({ user_id: id, pw_hash: await keyedHash(KEY, password) })).error, null);
    assertEquals((await db.rpc('demo_login_set', { p_enabled: true })).error, null);
    await fn({ db, id, email, password });
  } finally {
    await db.rpc('demo_login_set', { p_enabled: false });
    await db.from('demo_accounts').delete().eq('user_id', id);
    await db.from('profiles').delete().eq('id', id);
    await db.auth.admin.deleteUser(id);
  }
}

Deno.test('right password: a session, the token never in the reply, not cached', live, async () => {
  await withDemo(async ({ db, id, email, password }) => {
    const res = await createHandler(deps(db))(ask(email.toUpperCase(), password));
    assertEquals(res.status, 200);
    assertEquals(res.headers.get('Cache-Control'), 'no-store');
    const body = await res.json();
    assertEquals(Object.keys(body).sort(), ['access_token', 'expires_in', 'refresh_token']);
    const user = await admin().auth.getUser(body.access_token);
    assertEquals(user.data.user?.id, id);
  });
});

Deno.test('a demo sign-in alerts the founder once; a failed alert still signs in, a refusal alerts nobody', live, async () => {
  await withDemo(async ({ db, id, email, password }) => {
    const told: string[] = [];
    const ok = await createHandler({ ...deps(db), notify: async (u) => { told.push(u); } })(ask(email, password));
    assertEquals(ok.status, 200);
    assertEquals(told, [id]);
    const wrong = await createHandler({ ...deps(db), notify: async (u) => { told.push(u); } })(ask(email, 'wrong-password'));
    assertEquals(wrong.status, 401);
    assertEquals(told, [id]);
    const broken = await createHandler({ ...deps(db), notify: () => Promise.reject(new Error('mail down')) })(ask(email, password));
    assertEquals(broken.status, 200);
    const t0 = Date.now();
    const slow = await createHandler({ ...deps(db), notify: () => new Promise(() => {}) })(ask(email, password));
    assertEquals(slow.status, 200);
    assert(Date.now() - t0 < 10_000, 'a hanging alert must not hold the sign-in');
    const late = await createHandler({ ...deps(db), notify: () => new Promise((_, no) => setTimeout(() => no(new Error('late')), 4000)) })(ask(email, password));
    assertEquals(late.status, 200);
    await new Promise((r) => setTimeout(r, 1500)); // the late failure lands here; an unhandled one fails the test
  });
});

Deno.test('every refusal looks the same', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const h = createHandler(deps(db));
    const answers: string[] = [];
    const record = async (res: Response) => answers.push(`${res.status} ${await res.text()}`);
    await record(await h(ask(email, password + 'x')));                       // wrong password
    await record(await h(ask('nobody@demo.claritypledge.com', password)));   // unknown email
    await record(await createHandler(deps(db, true))(ask(email, password))); // secret missing
    await db.rpc('demo_login_set', { p_enabled: false });
    await record(await h(ask(email, password)));                             // switch off
    assertEquals(new Set(answers).size, 1, answers.join(' | '));
    assert(answers[0].startsWith('401 '));
  });
});

Deno.test('the 11th try from one address in 15 minutes is refused', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const h = createHandler(deps(db));
    const ip = randomIp();
    for (let i = 0; i < DEMO_IP_LIMIT.limit; i++) assertEquals((await h(ask(email, 'wrong', ip))).status, 401);
    assertEquals((await h(ask(email, password, ip))).status, 429);
  });
});

Deno.test('twenty tries at once from one address: no more than ten get past the limit', live, async () => {
  await withDemo(async ({ db, email }) => {
    const h = createHandler(deps(db));
    const ip = randomIp();
    const all = await Promise.all(Array.from({ length: 20 }, () => h(ask(email, 'wrong', ip))));
    assertEquals(all.filter((r) => r.status === 429).length, 10);
  });
});

Deno.test('only the site and the app may call it', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const h = createHandler(deps(db));
    assertEquals((await h(ask(email, password, randomIp(), 'https://claritypledge-evil.vercel.app'))).status, 403);
    assertEquals((await h(ask(email, password, randomIp(), ''))).status, 403);
    assertEquals((await h(ask(email, password, randomIp(), 'http://localhost:5173'))).status, 403); // dev origins are off by default
    assertEquals((await h(ask(email, password, randomIp(), 'https://claritypledge.com'))).status, 200);
  });
});

Deno.test('after switch-off the old refresh token is refused', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const body = await (await createHandler(deps(db))(ask(email, password))).json();
    const c = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    // Control: while the switch is on, the refresh token works.
    const before = await c.auth.refreshSession({ refresh_token: body.refresh_token });
    assertEquals(before.error, null);
    assertEquals((await db.rpc('demo_login_set', { p_enabled: false })).error, null);
    const again = await c.auth.refreshSession({ refresh_token: before.data.session!.refresh_token });
    assertNotEquals(again.error, null);
  });
});

Deno.test('the database refuses changes to a demo account, and listing an admin', live, async () => {
  await withDemo(async ({ db, id }) => {
    assertNotEquals((await db.from('profiles').update({ is_admin: true }).eq('id', id)).error, null);
    assertNotEquals((await db.auth.admin.updateUserById(id, { email: 'other@demo.claritypledge.com' })).error, null);
    assertNotEquals((await db.auth.admin.deleteUser(id)).error, null);
    const adminRow = await db.from('profiles').select('id').eq('is_admin', true).limit(1).maybeSingle();
    if (adminRow.data) {
      assertNotEquals((await db.from('demo_accounts').insert({ user_id: adminRow.data.id, pw_hash: '0'.repeat(64) })).error, null);
    }
  });
});

Deno.test('switched off during a sign-in: refused, and that new session is dead', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const d = deps(db);
    let made: Session | null = null;
    const redeem = d.redeem;
    d.redeem = async (h) => {
      made = await redeem(h);
      await db.rpc('demo_login_set', { p_enabled: false });
      return made;
    };
    assertEquals((await createHandler(d)(ask(email, password))).status, 401);
    const c = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    assertNotEquals((await c.auth.refreshSession({ refresh_token: made!.refresh_token })).error, null);
  });
});

Deno.test('a sign-out that fails is never reported as a refusal or a success', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const d = deps(db);
    const redeem = d.redeem;
    d.redeem = async (h) => {
      const s = await redeem(h);
      await db.rpc('demo_login_set', { p_enabled: false });
      return s;
    };
    d.signOut = () => Promise.reject(new Error('auth down'));
    assertEquals((await createHandler(d)(ask(email, password))).status, 503);
  });
});

// ---- Done-When coverage added 2026-12-06 ----

Deno.test('an admin\'s email and an empty list get the same refusal as a wrong password', live, async () => {
  await withDemo(async ({ db, id, email, password }) => {
    const h = createHandler(deps(db));
    const answers: string[] = [];
    const record = async (res: Response) => answers.push(`${res.status} ${await res.text()}`);
    await record(await h(ask(email, password + 'x')));                         // baseline: wrong password
    // An admin. TEST allows exactly one (unique_admin); use it, or make one when there is none.
    const existing = await db.from('profiles').select('id, email').eq('is_admin', true).limit(1).maybeSingle();
    let adminId = existing.data?.id as string | undefined;
    let adminEmail = existing.data?.email as string | undefined;
    let madeHere = false;
    if (!adminId) {
      const made = await db.auth.admin.createUser({ email: `p1762-admin-${crypto.randomUUID().slice(0, 8)}@demo.claritypledge.com`, email_confirm: true });
      adminId = made.data.user!.id; adminEmail = made.data.user!.email!; madeHere = true;
    }
    try {
      if (madeHere) assertEquals((await db.from('profiles').insert({ id: adminId, name: 'P1762 Admin', email: adminEmail, slug: `p1762a-${adminId!.slice(0, 8)}`, is_admin: true })).error, null);
      // Profiles may lack an email; the sign-in system always has it.
      if (!adminEmail) adminEmail = (await db.auth.admin.getUserById(adminId!)).data.user?.email ?? undefined;
      assert(adminEmail, 'the admin has an email');
      await record(await h(ask(adminEmail!, password)));
      // Listing an admin is refused, so the admin can never be signed in this way.
      const listed = await db.from('demo_accounts').insert({ user_id: adminId!, pw_hash: await keyedHash(KEY, password) });
      if (!listed.error) await db.from('demo_accounts').delete().eq('user_id', adminId!); // a regression must not leave the admin listed
      assertNotEquals(listed.error, null);
    } finally {
      if (madeHere) { await db.from('profiles').delete().eq('id', adminId!); await db.auth.admin.deleteUser(adminId!); }
    }
    // The list emptied of this account (the only one this test listed): its right password is refused.
    assertEquals((await db.from('demo_accounts').delete().eq('user_id', id)).error, null);
    const left = await db.from('demo_accounts').select('user_id', { count: 'exact', head: true });
    assertEquals(left.count, 0, 'the list must be truly empty for this case');
    await record(await h(ask(email, password)));
    assertEquals(new Set(answers).size, 1, answers.join(' | '));
    assert(answers[0].startsWith('401 '));
  });
});

Deno.test('the 31st sign-in to one account in an hour is refused', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const h = createHandler(deps(db));
    for (let i = 0; i < 30; i++) assertEquals((await h(ask(email, password))).status, 200, `sign-in ${i + 1}`);
    const last = await h(ask(email, password)); // a fresh address each call, so this is the account limit, not the address one
    assertEquals(last.status, 401);
    assertEquals(await last.json(), { error: 'Wrong email or password.' });
  });
});

Deno.test('twenty sign-ins at once to one account with ten left: no more than ten pass, and the limit is spent', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const d = deps(db);
    const make = d.makeToken;
    let admitted = 0;
    d.makeToken = (e) => { admitted++; return make(e); }; // reached only after the account limit lets a request through
    const h = createHandler(d);
    for (let i = 0; i < 20; i++) assertEquals((await h(ask(email, password))).status, 200);
    assertEquals(admitted, 20);
    admitted = 0;
    const all = await Promise.all(Array.from({ length: 20 }, () => h(ask(email, password))));
    assertEquals(admitted, 10, 'exactly ten of twenty got past the account limit');
    const codes = all.map((r) => r.status);
    console.log('[p1762 burst]', JSON.stringify(codes));
    // The ten not admitted are refused by the account limit, never a 503.
    assertEquals(codes.filter((c) => c === 401).length, 10, codes.join(','));
    // Known: sign-ins to ONE account at the same moment mostly answer 503 "Try again later", because each new
    // one-time token replaces the last. Nothing else may appear.
    assert(codes.every((c) => c === 200 || c === 401 || c === 503), codes.join(','));
    // The limit was spent by the burst: the next sign-in is refused, whatever the burst's own answers were.
    assertEquals((await h(ask(email, password))).status, 401);
  });
});

Deno.test('a new password cannot be set on a listed account', live, async () => {
  await withDemo(async ({ db, id }) => {
    assertNotEquals((await db.auth.admin.updateUserById(id, { password: crypto.randomUUID() + 'Aa1!' })).error, null);
    // Control: the same call works on an account that is not listed, so the refusal above is the guard's.
    const other = await db.auth.admin.createUser({ email: `p1762-ctl-${crypto.randomUUID().slice(0, 8)}@demo.claritypledge.com`, email_confirm: true });
    try {
      assertEquals((await db.auth.admin.updateUserById(other.data.user!.id, { password: crypto.randomUUID() + 'Aa1!' })).error, null);
    } finally {
      await db.auth.admin.deleteUser(other.data.user!.id);
    }
  });
});

Deno.test('the one-time token appears nowhere in the reply', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const d = deps(db);
    const make = d.makeToken;
    let token = '';
    d.makeToken = async (e) => { token = (await make(e)) ?? ''; return token; };
    const res = await createHandler(d)(ask(email, password));
    assertEquals(res.status, 200);
    assert(token.length > 0);
    assert(!(await res.text()).includes(token));
    assert(![...res.headers.values()].some((v) => v.includes(token)));
    assertEquals(res.headers.get('Cache-Control'), 'no-store');
    const refused = await createHandler(d)(ask(email, 'wrong'));
    assertEquals(refused.status, 401);
    assertEquals(refused.headers.get('Cache-Control'), 'no-store');
  });
});

Deno.test('the Android app\'s address is answered, with CORS for it', live, async () => {
  await withDemo(async ({ db, email, password }) => {
    const h = createHandler(deps(db));
    const res = await h(ask(email, password, randomIp(), 'https://app-test.claritypledge.com'));
    assertEquals(res.status, 200);
    assertEquals(res.headers.get('Access-Control-Allow-Origin'), 'https://app-test.claritypledge.com');
    const pre = await h(new Request('http://x/demo-login', { method: 'OPTIONS', headers: { Origin: 'https://claritypledge.com' } }));
    assertEquals(pre.headers.get('Access-Control-Allow-Origin'), 'https://claritypledge.com');
  });
});
