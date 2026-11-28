/**
 * @file 20261128070425_p1738_push_registrations.spec.ts
 * @description P1738 Solution 3: a store-app phone registers its push token, bound to the signed-in session.
 *
 * Calls the real RPCs as real signed-in users against TEST:
 *   - a live session registers, bound to its session id; the row is not readable by the user directly;
 *   - a caller with no account and a signed-in anonymous account are refused; the server role cannot write rows;
 *   - bad input is refused; the token shape accepts a dot and 1024 characters;
 *   - an account keeps at most 10 phones, and registering drops its phones whose session ended (fix migration 20261128071832);
 *   - a late unregister from an ended session leaves the row a newer session registered (fix migration 20261128072752);
 *   - a registration never removes another account's rows; a move re-binds the session and restarts created_at;
 *   - the same token registered by another account moves to that account, and the first account cannot remove it;
 *   - a session that has signed out can no longer register with its still-unexpired access token;
 *   - deleting the account removes its rows (foreign key, cascade);
 *   - unregister needs both the account and the session to match (forged claims over SQL);
 *   - opt-in (P1592_INTERLEAVING=1): a registration queued behind the account lock whose session ends while it waits
 *     is refused and leaves the newer session's row (fix migration 20261128073637).
 *
 * Run against test DB:  npx playwright test --project=integration e2e/integration/20261128070425_p1738_push_registrations.spec.ts
 */

import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, generateTestEmail, deleteTestUsers, TEST_PASSWORD } from '../helpers/test-user';
import { testDbSql } from '../helpers/test-db-sql';
import { psql, runSql, dropHeld, HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON } from '../helpers/test-psql';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY!;

/** A signed-in client of its own, so signing it out never touches another test's session. */
async function signIn(email: string): Promise<{ client: SupabaseClient; accessToken: string }> {
  const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  expect(error).toBeNull();
  return { client, accessToken: data.session!.access_token };
}

/** A client that sends a fixed access token, as the store app would after a sign-out it did not see. */
function withToken(accessToken: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function rowOf(token: string): Promise<{ user_id: string; session_id: string } | null> {
  const { data, error } = await supabaseAdmin.from('push_registrations').select('user_id, session_id').eq('token', token).maybeSingle();
  expect(error).toBeNull();
  return (data as { user_id: string; session_id: string } | null) ?? null;
}

async function createdAtOf(token: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('push_registrations').select('created_at').eq('token', token).maybeSingle();
  expect(error).toBeNull();
  return (data?.created_at as string | undefined) ?? null;
}

async function ownerOf(token: string): Promise<string | null> {
  return (await rowOf(token))?.user_id ?? null;
}

/** The session id the auth server put in an access token. */
function sessionIdOf(accessToken: string): string {
  const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8')) as { session_id?: string };
  expect(payload.session_id).toBeTruthy();
  return payload.session_id!;
}

const freshToken = (label: string) => `p1738test_${label}_${randomBytes(24).toString('hex')}`;

test.describe.serial('P1738 push registrations', () => {
  const token = `p1738test_${randomBytes(24).toString('hex')}`;
  const userIds: string[] = [];
  let emailA: string;
  let emailB: string;
  let idA: string;
  let idB: string;
  let emailC: string;
  let idC: string;

  test.beforeAll(async () => {
    emailA = generateTestEmail();
    emailB = generateTestEmail();
    emailC = generateTestEmail();
    // Each id is recorded as soon as it exists, so a failed later creation still cleans up the earlier ones.
    idA = (await createTestUser({ email: emailA, name: 'Push Registrant A' })).user.id;
    userIds.push(idA);
    idB = (await createTestUser({ email: emailB, name: 'Push Registrant B' })).user.id;
    userIds.push(idB);
    idC = (await createTestUser({ email: emailC, name: 'Push Bystander C' })).user.id;
    userIds.push(idC);
  });

  test("one account's registration never removes another account's phones, live or ended", async () => {
    const live = await signIn(emailC);
    const liveToken = freshToken('cLive');
    expect((await live.client.rpc('register_push_token', { p_token: liveToken, p_shell: 'twa' })).error).toBeNull();
    const ended = await signIn(emailC);
    const endedToken = freshToken('cEnded');
    expect((await ended.client.rpc('register_push_token', { p_token: endedToken, p_shell: 'twa' })).error).toBeNull();
    expect((await ended.client.auth.signOut({ scope: 'local' })).error).toBeNull();

    // A's registration runs both clean-ups (ended sessions, then the 10-phone cap); each is limited to A's own rows.
    const a = await signIn(emailA);
    const aToken = freshToken('aOnce');
    expect((await a.client.rpc('register_push_token', { p_token: aToken, p_shell: 'twa' })).error).toBeNull();
    expect(await ownerOf(liveToken)).toBe(idC);
    expect(await ownerOf(endedToken)).toBe(idC);
    await supabaseAdmin.from('push_registrations').delete().in('user_id', [idA, idC]);
  });

  test.afterAll(async () => {
    await supabaseAdmin.from('push_registrations').delete().eq('token', token);
    const remaining = userIds.filter((id) => id !== '');
    if (remaining.length) await supabaseAdmin.from('push_registrations').delete().in('user_id', remaining);
    if (remaining.length) await deleteTestUsers(remaining);
  });

  test('a live session registers its token, bound to that session, and cannot read the table directly', async () => {
    const { client, accessToken } = await signIn(emailA);
    const { error } = await client.rpc('register_push_token', { p_token: token, p_shell: 'twa', p_app_version: '1.0' });
    expect(error).toBeNull();
    expect(await rowOf(token)).toEqual({ user_id: idA, session_id: sessionIdOf(accessToken) });

    const read = await client.from('push_registrations').select('token');
    expect(read.error?.code).toBe('42501');
  });

  test('a caller with no account, and a signed-in anonymous account, cannot register', async () => {
    const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error } = await anon.rpc('register_push_token', { p_token: freshToken('anon'), p_shell: 'twa' });
    expect(error?.code).toBe('42501');

    const guest = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const signed = await guest.auth.signInAnonymously();
    expect(signed.error).toBeNull();
    try {
      const guestToken = freshToken('guest');
      const refused = await guest.rpc('register_push_token', { p_token: guestToken, p_shell: 'twa' });
      expect(refused.error?.code).toBe('42501');
      expect(await ownerOf(guestToken)).toBeNull();
    } finally {
      // The purge helper refuses users this process did not create; the P880 suite removes its anonymous user the same way.
      // deleteUser reports failure in its result, not by throwing, so read it: a leaked anonymous user must show.
      const removed = await supabaseAdmin.auth.admin.deleteUser(signed.data.user!.id);
      expect.soft(removed.error, `anonymous user cleanup: ${removed.error?.message}`).toBeNull();
    }
  });

  test('the server role reads and deletes rows but cannot write them', async () => {
    const insert = await supabaseAdmin
      .from('push_registrations')
      .insert({ token: freshToken('sr'), user_id: idA, session_id: idA, shell: 'twa' });
    expect(insert.error?.code).toBe('42501');
    const update = await supabaseAdmin.from('push_registrations').update({ shell: 'twa' }).eq('user_id', idA);
    expect(update.error?.code).toBe('42501');
  });

  test('bad input is refused; a token with a dot and a 1024-character token are accepted', async () => {
    const { client } = await signIn(emailA);
    for (const args of [
      { p_token: 'short', p_shell: 'twa' },
      { p_token: `${token}!`, p_shell: 'twa' },
      { p_token: 'a'.repeat(1025), p_shell: 'twa' },
      { p_token: token, p_shell: 'web' },
      { p_token: token, p_shell: 'twa', p_app_version: '1.0; x' },
    ]) {
      const { error } = await client.rpc('register_push_token', args);
      expect(error?.code, JSON.stringify(args).slice(0, 80)).toBe('22023');
    }
    for (const ok of [`${freshToken('dot')}.part`, `p1738test_${'b'.repeat(1014)}`]) {
      expect(ok.length).toBeLessThanOrEqual(1024);
      expect((await client.rpc('register_push_token', { p_token: ok, p_shell: 'twa' })).error).toBeNull();
      expect(await ownerOf(ok)).toBe(idA);
      expect((await client.rpc('unregister_push_token', { p_token: ok })).error).toBeNull();
    }
  });

  test('an account keeps at most 10 phones: the 11th registration drops the least recent, never itself', async () => {
    const { client } = await signIn(emailA);
    await supabaseAdmin.from('push_registrations').delete().eq('user_id', idA).neq('token', token);
    const extra = Array.from({ length: 10 }, (_, i) => freshToken(`cap${i}`));
    for (const t of extra) {
      expect((await client.rpc('register_push_token', { p_token: t, p_shell: 'twa' })).error).toBeNull();
    }
    // `token` was registered first, so it is the one dropped.
    const { data, error } = await supabaseAdmin.from('push_registrations').select('token').eq('user_id', idA);
    expect(error).toBeNull();
    const kept = (data ?? []).map((r) => r.token as string);
    expect(kept).toHaveLength(10);
    expect(kept).not.toContain(token);
    expect(kept).toContain(extra[9]);
    await supabaseAdmin.from('push_registrations').delete().eq('user_id', idA);
  });

  test("registering drops the account's phones whose session has ended", async () => {
    const first = await signIn(emailA);
    const oldPhone = freshToken('old');
    expect((await first.client.rpc('register_push_token', { p_token: oldPhone, p_shell: 'twa' })).error).toBeNull();
    expect((await first.client.auth.signOut({ scope: 'local' })).error).toBeNull();
    expect(await ownerOf(oldPhone)).toBe(idA);

    const second = await signIn(emailA);
    const newPhone = freshToken('new');
    expect((await second.client.rpc('register_push_token', { p_token: newPhone, p_shell: 'twa' })).error).toBeNull();
    expect(await ownerOf(oldPhone)).toBeNull();
    expect(await ownerOf(newPhone)).toBe(idA);

    // The same phone signed in again: a late unregister from the ended session leaves the new row (fix 20261128072752).
    expect((await second.client.rpc('register_push_token', { p_token: oldPhone, p_shell: 'twa' })).error).toBeNull();
    expect((await withToken(first.accessToken).rpc('unregister_push_token', { p_token: oldPhone })).error).toBeNull();
    expect(await rowOf(oldPhone)).toEqual({ user_id: idA, session_id: sessionIdOf(second.accessToken) });
    expect((await second.client.rpc('unregister_push_token', { p_token: oldPhone })).error).toBeNull();
    expect(await ownerOf(oldPhone)).toBeNull();
    await supabaseAdmin.from('push_registrations').delete().eq('user_id', idA);
    // the later tests start from `token` registered to nobody
    expect((await second.client.rpc('register_push_token', { p_token: token, p_shell: 'twa' })).error).toBeNull();
  });

  test('the same token moves to the account that registers it; the old account cannot remove it', async () => {
    // The forged-claims check below opens one SSH session to the TEST server, which can take over 30 s on a slow route.
    test.setTimeout(120_000);
    const createdBefore = await createdAtOf(token);
    expect(createdBefore).not.toBeNull();
    const b = await signIn(emailB);
    expect((await b.client.rpc('register_push_token', { p_token: token, p_shell: 'capacitor' })).error).toBeNull();
    expect(await rowOf(token)).toEqual({ user_id: idB, session_id: sessionIdOf(b.accessToken) });
    // A move starts a fresh registration time; a re-register by the same account keeps it.
    const createdMoved = await createdAtOf(token);
    expect(Date.parse(createdMoved!)).toBeGreaterThan(Date.parse(createdBefore!));
    expect((await b.client.rpc('register_push_token', { p_token: token, p_shell: 'capacitor' })).error).toBeNull();
    expect(await createdAtOf(token)).toBe(createdMoved);

    const a = await signIn(emailA);
    expect((await a.client.rpc('unregister_push_token', { p_token: token })).error).toBeNull();
    expect(await ownerOf(token)).toBe(idB);
    // The account check on its own: a caller claiming B's live session but A's account removes nothing.
    // Only SQL can send that pair; a real token never carries another account's session.
    const forged = await testDbSql<{ n: number }>(
      `SELECT set_config('request.jwt.claims', '${JSON.stringify({ sub: idA, role: 'authenticated', session_id: sessionIdOf(b.accessToken) })}', true);`
      + ` SET LOCAL ROLE authenticated; SELECT public.unregister_push_token('${token}'); RESET ROLE;`
      + ` SELECT count(*)::int AS n FROM public.push_registrations WHERE token = '${token}';`);
    expect(forged[0]?.n).toBe(1);

    expect((await b.client.rpc('unregister_push_token', { p_token: token })).error).toBeNull();
    expect(await ownerOf(token)).toBeNull();
  });

  test('a registration queued behind the account lock is refused if its session ends while it waits', async () => {
    test.skip(!HELD_LOCK_ENABLED, HELD_LOCK_SKIP_REASON);
    // Each psql session opens its own IAP tunnel (several seconds apiece), so this case needs more than the default.
    test.setTimeout(300_000);
    const app = `p1738_hold_${randomBytes(3).toString('hex')}`;
    const queued = `p1738_queued_${randomBytes(3).toString('hex')}`;
    const older = await signIn(emailA);
    const newer = await signIn(emailA);
    const phone = freshToken('queued');
    expect((await newer.client.rpc('register_push_token', { p_token: phone, p_shell: 'twa' })).error).toBeNull();
    // Hold A's account lock (the same key the function takes), so the older session's call queues behind it.
    const hold = psql(`SET application_name = '${app}'; SELECT pg_advisory_lock(hashtextextended('p1738.push_registrations:${idA}', 0));`
      + ` SELECT 'H_HELD'; SELECT pg_sleep(180);`); // bounded: a lock a failed cleanup leaves behind ends by itself
    let q: ReturnType<typeof psql> | undefined;
    try {
      await hold.seen('H_HELD');
      const claims = JSON.stringify({ sub: idA, role: 'authenticated', session_id: sessionIdOf(older.accessToken) });
      // The 150 s timeout bounds how long cleanup waits for this call if stopping it fails.
      q = psql(`SET application_name = '${queued}'; BEGIN; SELECT set_config('request.jwt.claims', '${claims}', true);`
        + ` SET LOCAL ROLE authenticated; SET LOCAL statement_timeout = '150s'; SELECT 'Q_START'; SELECT public.register_push_token('${phone}', 'twa'); COMMIT; SELECT 'Q_DONE';`);
      await q.seen('Q_START');
      let blocked = false;
      for (let i = 0; i < 15 && !blocked; i++) {
        const out = await runSql(`SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a USING (pid) WHERE a.application_name = '${queued}' AND NOT l.granted;`);
        blocked = /^[1-9]\d*$/m.test(out);
      }
      expect(blocked, 'the older session\'s registration is waiting on the account lock').toBe(true);
      // Control on the same route the queued call reads: the older session is live before the sign-out and gone after,
      // so a refusal can only come from the check after the lock seeing the sign-out.
      // The same predicate the function applies: this account's session, not past its not_after.
      const liveSql = `SELECT 'LIVE=' || count(*) FROM auth.sessions WHERE id = '${sessionIdOf(older.accessToken)}' AND user_id = '${idA}' AND (not_after IS NULL OR not_after > now());`;
      expect(await runSql(liveSql)).toContain('LIVE=1');
      // The older session signs out while its call waits, then the lock is released.
      expect((await older.client.auth.signOut({ scope: 'local' })).error).toBeNull();
      expect(await runSql(liveSql)).toContain('LIVE=0');
      await dropHeld(app);
      await q.done;
      expect(q.out).toContain('push: session ended');
      expect(q.out).not.toContain('Q_DONE');
      expect(await rowOf(phone)).toEqual({ user_id: idA, session_id: sessionIdOf(newer.accessToken) });
    } finally {
      // The queued call first, so on a failed run it cannot take the released lock and commit the write this test forbids.
      await dropHeld(queued);
      await dropHeld(app);
      // Wait for the queued call to end, so anything it commits on a failed run lands before the row delete below.
      await q?.done;
      // dropHeld does not report a failed SSH call, so confirm neither backend is left holding or waiting on A's lock.
      // A terminated backend can still be exiting when the next query runs, so look up to 3 times before failing.
      let left = '';
      for (let i = 0; i < 3 && !left.includes('LEFT=0'); i++) {
        left = await runSql(`SELECT 'LEFT=' || count(*) FROM pg_stat_activity WHERE application_name IN ('${app}', '${queued}');`);
      }
      expect.soft(left, 'held-lock backends left after cleanup').toContain('LEFT=0');
      await supabaseAdmin.from('push_registrations').delete().eq('user_id', idA);
    }
  });

  test('after sign-out, the still-unexpired access token can no longer register', async () => {
    const { client, accessToken } = await signIn(emailB);
    expect((await client.auth.signOut({ scope: 'local' })).error).toBeNull();

    const { error } = await withToken(accessToken).rpc('register_push_token', { p_token: token, p_shell: 'twa' });
    expect(error?.code).toBe('42501');
    expect(error?.message).toBe('push: session ended');
    expect(await ownerOf(token)).toBeNull();
  });

  test('deleting the account removes its registration', async () => {
    const { client } = await signIn(emailB);
    expect((await client.rpc('register_push_token', { p_token: token, p_shell: 'twa' })).error).toBeNull();
    expect(await ownerOf(token)).toBe(idB);

    await deleteTestUsers([idB]);
    userIds[userIds.indexOf(idB)] = '';
    expect(await ownerOf(token)).toBeNull();
  });
});
