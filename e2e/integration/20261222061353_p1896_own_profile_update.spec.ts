/**
 * P1896: a signed-in member saves their own profile through the real API, against TEST. The profiles UPDATE rule once read
 * profiles inside its own check, and a later SELECT rule made Postgres refuse every save (42P17). Each refusal below sits
 * next to a passing save, so "nothing changed" cannot be the same breakage again.
 *
 * Run: npx playwright test --project=integration <this file>
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUsers, type TestUser } from '../helpers/test-user';
import { anonClient, signIn, type SignedIn } from '../helpers/test-chat';
import { testDbSql } from '../helpers/test-db-sql';

test.describe.configure({ mode: 'serial' });
let me: SignedIn;
let other: SignedIn;
const users: TestUser[] = [];

const row = async (id: string) => {
  const { data, error } = await supabaseAdmin.from('profiles').select('role, accepted_terms_version, is_test_account').eq('id', id).single();
  if (error) throw error;
  return data;
};

test.beforeAll(async () => {
  // One at a time, so the first is still deleted if the second cannot be made.
  for (const name of ['P1896 Me', 'P1896 Other']) users.push(await createTestUser({ name }));
  [me, other] = await Promise.all(users.map((u) => signIn(u)));
});
test.afterAll(async () => { await deleteTestUsers(users.map((u) => u.user.id)); });

test('a member saves their own profile and the terms version they accepted', async () => {
  const { error } = await me.client.from('profiles').update({ role: 'Baker', accepted_terms_version: 'v1.0' }).eq('id', me.userId);
  expect(error).toBeNull();
  expect(await row(me.userId)).toMatchObject({ role: 'Baker', accepted_terms_version: 'v1.0' });
});

test('nobody else can change it, signed in or out', async () => {
  for (const c of [other.client, anonClient()]) {
    const { error } = await c.from('profiles').update({ role: 'Changed' }).eq('id', me.userId);
    expect(error).toBeNull(); // matches no row, as before
  }
  expect((await row(me.userId)).role).toBe('Baker');
});

test('a member cannot change their own test-account flag', async () => {
  const before = (await row(me.userId)).is_test_account;
  const { error } = await me.client.from('profiles').update({ is_test_account: !before }).eq('id', me.userId);
  expect(error?.code).toBe('42501');
  expect((await row(me.userId)).is_test_account).toBe(before);
});

test('no table has a rule that reads the same table directly', async () => {
  // Derived from the live catalog. The control is the shape this bug had, matched by the same expression.
  const readsItself = `body ~* ('\\m(from|join)\\s+(only\\s+)?\\(*("?public"?\\.)?"?' || tablename || '\\M')`;
  const rows = (await testDbSql(`
    WITH rules AS (
      SELECT tablename::text, policyname::text, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS body FROM pg_policies WHERE schemaname = 'public'
      UNION ALL SELECT 'profiles', 'CONTROL', '( SELECT profiles_1.is_test_account FROM profiles profiles_1)')
    SELECT policyname, tablename FROM rules WHERE ${readsItself}`)) as Array<{ policyname: string; tablename: string }>;
  expect(rows.map((r) => `${r.tablename}: ${r.policyname}`)).toEqual(['profiles: CONTROL']);
});
