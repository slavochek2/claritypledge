/**
 * P1945 Part C, live: a member whose app is in another language gets answers that fit it, from the real functions and models on TEST.
 * Support names the buttons as a German member's app shows them and leaves plan and payment names in English; the mirror answers a
 * member with a Russian app in Russian.
 *
 * Opt-in, because it spends model credits (24 Support answers and one mirror reply, about a dollar): P1945_AI=1
 * Support writes no quotation marks, so a button it made up cannot be told from an ordinary word by a program: read the answers too.
 * Needs the functions of this branch on TEST (E2E_REQUIRE_FUNCTIONS=1). The answers are written to test-results/p1945-answers.md.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { mirrorOf, ok, purgeChatFor, RUN, signIn, type SignedIn } from '../helpers/test-chat';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { readTranslations } from '../../scripts/i18n/catalogs';
import { STORE_APP_PLAN_LINE } from '../../supabase/functions/_shared/store-app-plan-line';
import { SUPPORT_NAMES } from '../../supabase/functions/_shared/support-names.generated';

test.describe.configure({ timeout: 540_000, retries: 0 }); // a second try would hide a wrong answer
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
  ['Was kostet Premium und wo kaufe ich es?', 'Pricing'], ['Was ist Guided start?', 'Guided start'], ['Wie kündige ich mein Abo?', 'Manage subscription'],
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
const mirrors: string[] = [];
test.afterAll(async () => {
  await purgeChatFor(users.map((u) => u.user.id), mirrors);
  for (const u of users) await deleteTestUser(u.user.id).catch(() => {});
});

/** Whole words, so that "Mehr" is not found inside "mehrere". */
const says = (answer: string, name: string) => new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').test(answer);

async function asker(name: string): Promise<(text: string, in_app?: boolean) => Promise<string>> {
  const s = await member(name, 'de');
  const { error: notListed } = await supabaseAdmin.from('support_testers').insert({ profile_id: s.userId }); // on TEST only testers see Support
  expect(notListed, notListed?.message).toBeNull();
  return async (text, in_app = false) => {
    const { error } = await s.client.functions.invoke('support-agent', { body: { ask: { client_id: randomUUID(), text }, in_app } });
    expect(error, `${text}: ${error?.message}`).toBeNull();
    const rows = await ok<{ role: string; body: string }[]>(s.client.from('support_messages').select('role, body').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1), 'the answer');
    expect(rows[0]?.role, text).toBe('agent');
    return rows[0]!.body;
  };
}
/** Names that are English in every language. */
const PLANS = ['Premium', 'Guided start', 'Work with the founder', 'Pricing'];
/** German words that are spelled like the English name of a button. */
const ALSO_GERMAN = ['Block', 'Partners'];

/** What is wrong with a German answer that should name one of `names`. */
function wrongIn(q: string, names: string[], a: string): string[] {
  const german = SUPPORT_NAMES.de!;
  const known = new Set([...Object.values(readTranslations('de')).map((s) => s.replace(/\s*[→›]$/, '')), ...PLANS]);
  const own = names.map((n) => german[n] ?? n); // a name with no translation of its own stays English: Pricing
  const quoted = [...a.matchAll(/„([^“”"„]{1,60})[“”"]|"([^"\n]{1,60})"|«([^»]{1,60})»|\*\*([^*\n]{1,60})\*\*/g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4]!).replace(/[.,:]$/, '').trim());
  return [
    ...own.filter((n) => !known.has(n)).map((n) => `"${n}" is not in the German catalog`),
    ...(own.some((n) => says(a, n)) ? [] : [`says none of ${own.join(', ')}`]),
    ...quoted.filter((n) => !known.has(n)).map((n) => `"${n}" is no name in the app`),
    ...Object.entries(german).filter(([e, o]) => e !== o && !ALSO_GERMAN.includes(e) && says(a, e)).map(([e, o]) => `"${e}" is "${o}" in the app`),
    ...(/Preis(e?-?)seite|Preisübersicht|(auf|unter|Seite) „?Preise/i.test(a) ? ['the pricing page is called Pricing'] : []),
    ...(/mit Karte (be)?zahlen|(Geführter|Begleiteter) Start|Mit dem Gründer arbeiten|Prämien?-?(Plan|Paket)/i.test(a) ? ['names of plans and of ways to pay stay English'] : []),
    ...(/(?<!\p{L})Punkten?(?!\p{L})/u.test(a) ? ['a point is an Aussage in the app; Punkte are a score'] : []),
  ].map((w) => `${q}: ${w}`);
}

test('the check itself finds what a wrong answer could hold', () => {
  const found = (a: string) => wrongIn('q', ['Settings'], a);
  expect(found('Öffne Einstellungen und tippe auf Änderungen speichern.')).toEqual([]);
  for (const bad of ['Öffne Settings.', 'Einstellungen, dann Report.', 'Einstellungen, dann „Kontoverwaltung“.', 'Einstellungen, dann die Preisseite.', 'Einstellungen, dann Mit Karte bezahlen.', 'Einstellungen, dann Geführter Start.', 'Einstellungen: deine Punkte bleiben.', 'Das weiß ich nicht.']) {
    expect(found(bad), bad).not.toEqual([]);
  }
});

test('Support names the buttons of a German member in German, and plans and the pricing page in English', async () => {
  const half = Math.ceil(QUESTIONS.length / 2);
  const answers = (await Promise.all([QUESTIONS.slice(0, half), QUESTIONS.slice(half)].map(async (mine, i) => {
    const say = await asker(`German ${i + 1}`);
    const out: { q: string; names: string[]; a: string }[] = [];
    for (const [q, ...names] of mine) out.push({ q, names, a: await say(q) });
    return out;
  }))).flat();
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/p1945-answers.md', answers.map((r) => `## ${r.q}\n${r.a}\n`).join('\n'));
  expect(answers.flatMap(({ q, names, a }) => wrongIn(q, names, a))).toEqual([]);
});

test('Support keeps the one line about plans in the store app, and speaks the language it is asked in', async () => {
  const say = await asker('Other');
  expect(await say('Was kostet Premium und wo kaufe ich es?', true)).toBe(STORE_APP_PLAN_LINE);
  const inApp = await say('Wo finde ich alles rund um mein Konto?', true);
  expect(inApp, 'the store app has no such page').not.toMatch(/Pricing|Preis/i);
  const english = await say('What is a point, and what is a story?');
  expect(english, 'an English question gets English words').toMatch(/\bstor(y|ies)\b/i);
  expect(english).not.toMatch(/Aussage|Geschichte/);
});

test('the mirror answers a member with a Russian app in Russian', async () => {
  const s = await member('Russian', 'ru');
  const mirror = await mirrorOf(s);
  mirrors.push(mirror);
  const { data } = await s.client.functions.invoke('mirror-reply', { body: { availability: true } });
  expect((data as { enabled?: boolean } | null)?.enabled, 'the mirror is on here').toBe(true);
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
