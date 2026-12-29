/**
 * P1945 Part C, live: a member whose app is in another language gets answers that fit it, from the real functions and models on TEST.
 * Support names the buttons as a German member's app shows them and leaves plan and payment names in English; the mirror answers a
 * member with a Russian app in Russian.
 *
 * Opt-in, because it spends model credits (20 Support answers and one mirror reply, under a dollar): P1945_AI=1
 * Needs the functions of this branch on TEST (E2E_REQUIRE_FUNCTIONS=1). The answers are written to test-results/p1945-answers.md.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { mirrorOf, ok, purgeChatFor, RUN, signIn, type SignedIn } from '../helpers/test-chat';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { readTranslations } from '../../scripts/i18n/catalogs';
import { SUPPORT_NAMES } from '../../supabase/functions/_shared/support-names.generated';

test.describe.configure({ mode: 'serial', timeout: 540_000 });
test.skip(process.env.P1945_AI !== '1', 'opt-in: spends model credits (P1945_AI=1)');

/** A question, and the names one of which its answer cannot do without, as the English guide writes them. */
const QUESTIONS: [string, ...string[]][] = [
  ['Wie starte ich einen Anruf mit zwei Leuten?', 'Start an instant meeting', 'Call'], ['Wie ändere ich meinen Namen?', 'Save Changes'],
  ['Wie schreibe ich einen Brief?', 'New letter'], ['Wie lösche ich mein Konto?', 'Delete my account'],
  ['Wo schalte ich E-Mails ab?', 'Settings'], ['Wie melde ich mich ab?', 'Log Out'],
  ['Wie plane ich ein Treffen für nächste Woche?', 'Create a meeting for later'], ['Wo finde ich archivierte Chats?', 'Archived'],
  ['Wo sehe ich meine Punkte und Geschichten?', 'My Profile'], ['Wie nehme ich ein Gespräch auf?', 'Start recording'],
  ['Wie lade ich jemanden in eine Gruppe ein?', 'Add people', 'Invite link'], ['Wie blockiere ich jemanden?', 'Block'],
  ['Wie melde ich mich mit Google an?', 'Continue with Google'], ['Wie melde ich mich für ein Event an und wie sage ich ab?', "Can't make it"],
  ['Wo finde ich meine früheren Sitzungen?', 'Session History'], ['Wie beende ich einen Anruf?', 'End call', 'Leave'],
  ['Was kostet Premium und wo kaufe ich es?', 'Pricing'], ['Wie kündige ich mein Abo?', 'Manage subscription'],
  ['Wo sehe ich, wie viel ich diesen Monat verbraucht habe?', 'Usage'], ['Was passiert mit meinen Inhalten, wenn ich mein Konto lösche?', 'Points'],
];
const users: TestUser[] = [];
const member = async (name: string, language: string): Promise<SignedIn> => {
  const user = await createTestUser({ name: `P1945 ${name} ${RUN}` });
  users.push(user);
  const { error } = await supabaseAdmin.from('profiles').update({ preferred_language: language }).eq('id', user.user.id);
  expect(error, error?.message).toBeNull();
  return signIn(user);
};
test.afterAll(async () => {
  await purgeChatFor(users.map((u) => u.user.id), []);
  for (const u of users) await deleteTestUser(u.user.id).catch(() => {});
});

/** Whole words, so that "Mehr" is not found inside "mehrere". */
const says = (answer: string, name: string) => new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').test(answer);

test('Support names the buttons of a German member in German, and the pricing page in English', async () => {
  const german = SUPPORT_NAMES.de!;
  const catalog = new Set(Object.values(readTranslations('de')).map((s) => s.replace(/\s*[→›]$/, '')));
  // A name that is an everyday word elsewhere in an answer ("Call", "You") would be a false alarm; an English name of two words is not one.
  const translated = Object.entries(german).filter(([english, own]) => english !== own && english.includes(' '));
  const half = Math.ceil(QUESTIONS.length / 2);
  const answers = (await Promise.all([QUESTIONS.slice(0, half), QUESTIONS.slice(half)].map(async (mine, i) => {
    const s = await member(`German ${i + 1}`, 'de');
    const { error: notListed } = await supabaseAdmin.from('support_testers').insert({ profile_id: s.userId }); // on TEST only testers see Support
    expect(notListed, notListed?.message).toBeNull();
    const out: { q: string; names: string[]; a: string }[] = [];
    for (const [q, ...names] of mine) {
      const { error } = await s.client.functions.invoke('support-agent', { body: { ask: { client_id: randomUUID(), text: q } } });
      expect(error, `${q}: ${error?.message}`).toBeNull();
      const rows = await ok<{ role: string; body: string }[]>(s.client.from('support_messages').select('role, body').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1), 'the answer');
      expect(rows[0]?.role, q).toBe('agent');
      out.push({ q, names, a: rows[0]!.body });
    }
    return out;
  }))).flat();
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/p1945-answers.md', answers.map((r) => `## ${r.q}\n${r.a}\n`).join('\n'));
  const wrong = answers.flatMap(({ q, names, a }) => {
    const own = names.map((n) => german[n] ?? n); // a name with no translation of its own stays English: Pricing
    return [
      ...own.filter((n) => !catalog.has(n)).map((n) => `${q}: "${n}" is not in the German catalog`),
      ...(own.some((n) => says(a, n)) ? [] : [`${q}: says none of ${own.join(', ')}`]),
      ...translated.filter(([english]) => says(a, english)).map(([english, o]) => `${q}: "${english}" is "${o}" in the app`),
      ...(/Preis(e?-?)seite|Preisübersicht/i.test(a) ? [`${q}: the pricing page is called Pricing`] : []),
    ];
  });
  expect(wrong).toEqual([]);
});

test('the mirror answers a member with a Russian app in Russian', async () => {
  const s = await member('Russian', 'ru');
  const mirror = await mirrorOf(s);
  const { data } = await s.client.functions.invoke('mirror-reply', { body: { availability: true } });
  test.skip((data as { enabled?: boolean } | null)?.enabled !== true, 'the mirror is off on this project');
  // Words of no language, so only the profile can decide.
  const message = await ok<{ id: string }>(s.client.rpc('send_chat_message', { p_conversation: mirror, p_body: '👋 🙂' }), 'send');
  const { error } = await s.client.functions.invoke('mirror-reply', { body: { message_id: message.id } });
  expect(error, error?.message).toBeNull();
  const { data: job } = await supabaseAdmin.from('mirror_jobs').select('state, reply_message_id').eq('trigger_message_id', message.id).single();
  expect(job?.state).toBe('done');
  const { data: reply } = await supabaseAdmin.from('chat_messages').select('body').eq('id', job!.reply_message_id).single();
  const letters = (reply?.body ?? '').match(/\p{L}/gu) ?? [];
  expect(letters.length).toBeGreaterThan(5);
  expect(letters.filter((l: string) => /\p{Script=Cyrillic}/u.test(l)).length / letters.length, reply?.body).toBeGreaterThan(0.8);
});
