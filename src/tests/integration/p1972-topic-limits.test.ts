/**
 * @file p1972-topic-limits.test.ts
 * @description P1972: a person's daily limits on the topics page hold when the calls arrive at the same moment.
 *
 *   npm run test:integration -- p1972
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

import { supabaseAdmin } from '../../../e2e/helpers/supabase-admin';
import { createTestUser, deleteTestUser, TEST_PASSWORD, type TestUser } from '../../../e2e/helpers/test-user';

const tag = `p1972-${randomUUID().slice(0, 8)}`;
const codes = (answers: { error: { code: string } | null }[]) => answers.map((a) => a.error?.code ?? 'ok').sort();

describe('P1972: the topic limits hold for calls sent together', () => {
  let person: TestUser | undefined;
  let client: SupabaseClient;

  beforeAll(async () => {
    person = await createTestUser({ name: 'P1972 Person' });
    client = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await client.auth.signInWithPassword({ email: person.email, password: TEST_PASSWORD });
    if (error) throw error;
  });

  /** Rows this person has in a table, as the database holds them. */
  const stored = async (table: 'topic_candidates' | 'topic_suggestions', column: 'created_by' | 'user_id') => {
    const { count, error } = await supabaseAdmin.from(table).select('id', { count: 'exact', head: true }).eq(column, person!.user.id);
    if (error) throw error;
    return count;
  };

  afterAll(async () => {
    if (!person) return;
    const errors = [];
    for (const [table, column] of [['topic_suggestions', 'user_id'], ['topic_candidates', 'created_by']] as const) {
      errors.push((await supabaseAdmin.from(table).delete().eq(column, person.user.id)).error);
    }
    await deleteTestUser(person.user.id);
    expect(errors).toEqual([null, null]);
  });

  it('add_topic: 15 at once add 5, and the rest are told about the limit', async () => {
    const answers = await Promise.all(Array.from({ length: 15 }, (_, i) =>
      client.rpc('add_topic', { p_title: `${tag} ${i}`, p_note: null, p_link: null, p_anonymous: true })));
    expect(codes(answers)).toEqual([...Array(10).fill('54000'), ...Array(5).fill('ok')]);
    expect(answers.filter((a) => a.error?.message === 'rate limit')).toHaveLength(10);
    expect(await stored('topic_candidates', 'created_by')).toBe(5);
  });

  it('suggest_topic: 40 at once store 20', async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      client.rpc('suggest_topic', { p_topic_id: null, p_body: `${tag} ${i}` })));
    expect(codes(answers)).toEqual([...Array(20).fill('54000'), ...Array(20).fill('ok')]);
    expect(answers.filter((a) => a.error?.message === 'rate limit')).toHaveLength(20);
    expect(await stored('topic_suggestions', 'user_id')).toBe(20);
  });
});
