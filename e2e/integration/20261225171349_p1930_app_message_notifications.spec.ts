/**
 * @file 20261225171349_p1930_app_message_notifications.spec.ts
 * @description P1930: a phone says whether it rings and whether it shows messages, through the real API against TEST.
 *   - the three-argument call of apps already installed still works and means: rings, no messages;
 *   - a phone can take messages without ringing, and a later registration changes both;
 *   - the claim and the dead-phone drop (20261226010935) are closed to signed-in people; the server's drop removes phones.
 * Who gets which push is tested in scripts/test-p1930-app-message-notifications.sql, with an injected clock.
 *
 * Run: npx playwright test --project=integration e2e/integration/20261225171349_p1930_app_message_notifications.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, generateTestEmail, deleteTestUsers, TEST_PASSWORD } from '../helpers/test-user';

const phoneToken = () => `p1930test-${randomBytes(48).toString('hex')}`;

async function abilities(token: string): Promise<{ rings: boolean; messages: boolean } | null> {
  const { data, error } = await supabaseAdmin.from('push_registrations').select('rings, messages').eq('token', token).maybeSingle();
  expect(error).toBeNull();
  return data as { rings: boolean; messages: boolean } | null;
}

test.describe.serial('P1930 what a phone can do', () => {
  let userId: string | undefined;
  let phone: SupabaseClient;

  test.beforeAll(async () => {
    const email = generateTestEmail();
    userId = (await createTestUser({ email, name: 'App Phone' })).user.id;
    phone = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    expect((await phone.auth.signInWithPassword({ email, password: TEST_PASSWORD })).error).toBeNull();
  });

  test.afterAll(async () => {
    if (userId) await deleteTestUsers([userId]); // registrations go with the account (cascade)
  });

  test('an app already installed keeps ringing and gets no messages', async () => {
    const token = phoneToken();
    expect((await phone.rpc('register_push_token', { p_token: token, p_shell: 'capacitor', p_app_version: '1' })).error).toBeNull();
    expect(await abilities(token)).toEqual({ rings: true, messages: false });
  });

  test('a phone takes messages without ringing, and registering again changes both', async () => {
    const args = { p_token: phoneToken(), p_shell: 'capacitor', p_app_version: '2' };
    expect((await phone.rpc('register_push_token', { ...args, p_rings: false, p_messages: true })).error).toBeNull();
    expect(await abilities(args.p_token)).toEqual({ rings: false, messages: true });
    expect((await phone.rpc('register_push_token', { ...args, p_rings: true, p_messages: true })).error).toBeNull();
    expect(await abilities(args.p_token)).toEqual({ rings: true, messages: true });
  });

  test('only the server claims pushes and drops phones', async () => {
    const token = phoneToken();
    expect((await phone.rpc('register_push_token', { p_token: token, p_shell: 'capacitor', p_app_version: '2', p_messages: true })).error).toBeNull();
    expect((await phone.rpc('message_push_drop_phones', { p_tokens: [token] })).error?.code).toBe('42501');
    expect((await phone.rpc('message_push_claim')).error).not.toBeNull();
    expect(await abilities(token)).not.toBeNull();
    expect((await supabaseAdmin.rpc('message_push_drop_phones', { p_tokens: [token] })).error).toBeNull();
    expect(await abilities(token)).toBeNull();
  });
});
