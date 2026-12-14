/**
 * @file 20261214161348_p1812_web_push.spec.ts
 * @description P1812: a browser registers for push through the real API, as real signed-in users, against TEST.
 *   - a live session registers, bound to its session, and cannot read the table;
 *   - an address outside the known push services, a malformed key and a caller with no account are refused;
 *   - the next person on the same browser takes the address over, and the first can no longer remove it;
 *   - signing out ends the registration's use: the old access token cannot register again;
 *   - the claim and the switch are closed to signed-in people.
 * Who gets which push is tested in scripts/test-p1812-phone-alerts.sql, with an injected clock.
 *
 * Run: npx playwright test --project=integration e2e/integration/20261214161348_p1812_web_push.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, generateTestEmail, deleteTestUsers, TEST_PASSWORD } from '../helpers/test-user';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY!;

function client(accessToken?: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    ...(accessToken ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } } : {}),
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function signIn(email: string) {
  const c = client();
  const { data, error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  expect(error).toBeNull();
  return { client: c, accessToken: data.session!.access_token };
}

/** A browser's registration with made-up but well-shaped values. */
function browser() {
  return {
    p_endpoint: `https://fcm.googleapis.com/fcm/send/p1812test-${randomBytes(16).toString('hex')}`,
    p_p256dh: Buffer.concat([Buffer.from([4]), randomBytes(64)]).toString('base64url'),
    p_auth: randomBytes(16).toString('base64url'),
    p_platform: 'desktop',
  };
}

async function ownerOf(endpoint: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('push_registrations').select('user_id, kind').eq('token', endpoint).maybeSingle();
  expect(error).toBeNull();
  if (data) expect(data.kind).toBe('webpush');
  return (data?.user_id as string | undefined) ?? null;
}

test.describe.serial('P1812 browser push registration', () => {
  const userIds: string[] = [];
  let emailA: string;
  let emailB: string;
  let idA: string;
  let idB: string;

  test.beforeAll(async () => {
    emailA = generateTestEmail();
    emailB = generateTestEmail();
    idA = (await createTestUser({ email: emailA, name: 'Web Push A' })).user.id;
    userIds.push(idA);
    idB = (await createTestUser({ email: emailB, name: 'Web Push B' })).user.id;
    userIds.push(idB);
  });

  test.afterAll(async () => {
    if (userIds.length) await deleteTestUsers(userIds); // registrations go with the account (cascade)
  });

  test('a signed-in browser registers, and its person cannot read the table', async () => {
    const a = await signIn(emailA);
    const b = browser();
    expect((await a.client.rpc('register_web_push', b)).error).toBeNull();
    expect(await ownerOf(b.p_endpoint)).toBe(idA);
    const read = await a.client.from('push_registrations').select('token');
    expect(read.error !== null || (read.data ?? []).length === 0).toBe(true);
  });

  test('a foreign address, a malformed key and a caller with no account are refused', async () => {
    const a = await signIn(emailA);
    const foreign = { ...browser(), p_endpoint: 'https://example.com/fcm/send/p1812test-aaaaaaaaaaaa' };
    expect((await a.client.rpc('register_web_push', foreign)).error?.code).toBe('22023');
    expect((await a.client.rpc('register_web_push', { ...browser(), p_auth: 'short' })).error?.code).toBe('22023');
    const anonymous = browser();
    expect((await client().rpc('register_web_push', anonymous)).error).not.toBeNull();
    expect(await ownerOf(anonymous.p_endpoint)).toBeNull();
  });

  test('the next person on the browser takes the address, and the first cannot remove it', async () => {
    const shared = browser();
    const a = await signIn(emailA);
    expect((await a.client.rpc('register_web_push', shared)).error).toBeNull();
    const b = await signIn(emailB);
    expect((await b.client.rpc('register_web_push', shared)).error).toBeNull();
    expect(await ownerOf(shared.p_endpoint)).toBe(idB);
    await a.client.rpc('unregister_push_token', { p_token: shared.p_endpoint });
    expect(await ownerOf(shared.p_endpoint)).toBe(idB);
    expect((await b.client.rpc('unregister_push_token', { p_token: shared.p_endpoint })).error).toBeNull();
    expect(await ownerOf(shared.p_endpoint)).toBeNull();
  });

  test('after a sign-out the old access token cannot register', async () => {
    const a = await signIn(emailA);
    expect((await a.client.auth.signOut({ scope: 'local' })).error).toBeNull();
    const late = browser();
    expect((await client(a.accessToken).rpc('register_web_push', late)).error).not.toBeNull();
    expect(await ownerOf(late.p_endpoint)).toBeNull();
  });

  test('the claim and the switch are closed to signed-in people', async () => {
    const a = await signIn(emailA);
    for (const [fn, args] of [['message_push_claim', { p_limit: 1 }], ['message_push_set_enabled', { p_enabled: true }]] as const) {
      const { error } = await a.client.rpc(fn, args);
      expect(error, fn).not.toBeNull();
    }
  });
});
