/**
 * @file p1945-translate-content.spec.ts
 * @description P1945 B on TEST: who may have which text translated, and what is kept. Needs both p1945 migrations and the function
 * translate-content deployed. Without the translation service's key a text the reader may see is answered 502 (nothing is sent
 * anywhere); with it, 200. Either way a text they may not see is 404, and that is what this proves.
 *   npx playwright test --project=integration e2e/integration/p1945-translate-content.spec.ts
 */
import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestStory } from '../helpers/test-story';
import { createTestPoint, deleteTestPoint } from '../helpers/test-point';
import { anonClient, ok, purgeChatFor, refused, RUN, signIn, type Row, type SignedIn } from '../helpers/test-chat';
import { createTestAgreement } from '../helpers/test-agreement';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from '../helpers/test-organization';
import { createTestDelivery, createTestDoc, createTestLetter, createTestStorySnapshot, deleteTestLetter, getTestStoryVersionId, sealTestLetter } from '../helpers/test-letter';
import { TRANSLATOR } from '../../supabase/functions/translate-content/handler';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const users: TestUser[] = [];
const convs: string[] = [];
const guests: string[] = [];
const letters: string[] = [];
let A: SignedIn, B: SignedIn, C: SignedIn;
let org: TestOrganization | undefined;
let token: Record<'A' | 'B' | 'C', string>;
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const MISSING = '00000000-0000-4000-8000-000000000000';

async function ask(body: Record<string, unknown>, as?: string) {
  const res = await fetch(`${process.env.VITE_SUPABASE_URL}/functions/v1/translate-content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: process.env.VITE_SUPABASE_ANON_KEY!, Authorization: `Bearer ${as ?? process.env.VITE_SUPABASE_ANON_KEY}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}
/** The reader may see it: it got as far as the service (which may not be set up here). */
const MAY = [200, 502];

const keep = (id: string, text: string, body: string | null, kind = 'story') => ok<boolean>(supabaseAdmin.rpc('keep_content_translation', {
  p_kind: kind, p_id: id, p_hash: hash(text), p_target: 'ru', p_translator: TRANSLATOR, p_source_language: 'en', p_body: body,
}), 'keep');
const saved = async (id: string) => (await supabaseAdmin.from('content_translations').select('body').eq('content_id', id)).data ?? [];

/** A point stays when its author goes, so it is removed by hand. */
const points: string[] = [];
const pointOf = async (...a: [string, { statement: string; visibility?: 'private' | 'public' }]) => {
  const point = await createTestPoint(...a);
  points.push(point.id);
  return point;
};
const refusal = { status: 404, body: { error: 'not_found' } };

test.beforeAll(async () => {
  test.setTimeout(180_000);
  for (const l of ['A', 'B', 'C']) users.push(await createTestUser({ name: `Tr${l} ${RUN}` }));
  [A, B, C] = [await signIn(users[0]), await signIn(users[1]), await signIn(users[2])];
  // two people can open a chat only when they share something: here a group, without C
  org = await createTestOrganization({ name: `Tr group ${RUN}` });
  for (const s of [A, B]) await createTestMembership(org.id, s.userId);
  const at = async (s: SignedIn) => (await s.client.auth.getSession()).data.session!.access_token;
  token = { A: await at(A), B: await at(B), C: await at(C) };
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  for (const id of letters) await deleteTestLetter(id);
  for (const id of points) await deleteTestPoint(id);
  await purgeChatFor([...users.map((u) => u.user.id), ...guests], convs);
  for (const id of guests) await supabaseAdmin.auth.admin.deleteUser(id);
  if (org) await deleteTestOrganization(org.id);
  for (const u of users) await deleteTestUser(u.user.id);
});

test('a public story: anyone, signed in or not', async () => {
  const story = await createTestStory(A.userId, { content: `A story ${RUN}` });
  expect(MAY).toContain((await ask({ kind: 'story', id: story.id, target: 'ru' })).status);
  expect(MAY).toContain((await ask({ kind: 'story', id: story.id, target: 'ru' }, token.B)).status);
});

test('a private story or point: its author only, and "not allowed" reads like "not there"', async () => {
  const story = await createTestStory(A.userId, { content: `Private ${RUN}`, visibility: 'private' });
  expect(MAY).toContain((await ask({ kind: 'story', id: story.id, target: 'ru' }, token.A)).status);
  const none = await ask({ kind: 'story', id: MISSING, target: 'ru' }, token.B);
  expect(none).toEqual({ status: 404, body: { error: 'not_found' } });
  expect(await ask({ kind: 'story', id: story.id, target: 'ru' }, token.B)).toEqual(none);
  expect(await ask({ kind: 'story', id: story.id, target: 'ru' })).toEqual(none);
  expect(await keep(story.id, story.content, 'приватное')).toBe(false); // never kept on the server
  expect(await saved(story.id)).toEqual([]);

  const point = await pointOf(A.userId, { statement: `Private point ${RUN}`, visibility: 'private' });
  expect(MAY).toContain((await ask({ kind: 'point', id: point.id, target: 'ru' }, token.A)).status);
  expect(await ask({ kind: 'point', id: point.id, target: 'ru' }, token.B)).toEqual(none);
  expect(await ask({ kind: 'point', id: point.id, target: 'ru' })).toEqual(none);
  expect(await keep(point.id, point.statement, 'приватное', 'point')).toBe(false);
  expect(await saved(point.id)).toEqual([]);
});

test('a chat message: the people in the chat only', async () => {
  const dm = await ok<string>(A.client.rpc('start_dm', { p_other: B.userId }), 'dm');
  convs.push(dm);
  const msg = await ok<Row>(A.client.rpc('send_chat_message', { p_conversation: dm, p_body: `hello ${RUN}` }), 'send');
  expect(MAY).toContain((await ask({ kind: 'message', id: msg.id, target: 'ru' }, token.B)).status);
  expect((await ask({ kind: 'message', id: msg.id, target: 'ru' }, token.C)).status).toBe(404);
  expect((await ask({ kind: 'message', id: msg.id, target: 'ru' })).status).toBe(404);
  // made a voice message: its transcript is what is translated, and deleting it empties that too (chat_messages_voice_clear)
  await ok(supabaseAdmin.from('chat_messages').update({ body: null, audio_duration_ms: 1000, transcript_status: 'done', transcript: `said ${RUN}` }).eq('id', msg.id).select('id').single(), 'transcript');
  expect(MAY).toContain((await ask({ kind: 'message', id: msg.id, target: 'ru' }, token.B)).status);
  await ok(A.client.rpc('delete_chat_message', { p_message: msg.id }), 'delete');
  expect((await supabaseAdmin.from('chat_messages').select('transcript').eq('id', msg.id)).data).toEqual([{ transcript: null }]);
  expect((await ask({ kind: 'message', id: msg.id, target: 'ru' }, token.B)).status).toBe(404);
});

test('a sent letter: its invitation, its receiver and its sender; the answer to it: those two', async () => {
  const story = await createTestStory(A.userId, { content: `Letter ${RUN}`, visibility: 'private' });
  const [point, hidden] = [await pointOf(A.userId, { statement: `LP ${RUN}` }), await pointOf(A.userId, { statement: `LH ${RUN}` })];
  const letter = await createTestLetter(A.userId, (await createTestDoc(A.userId)).id);
  letters.push(letter.id);
  await createTestStorySnapshot(letter.id, story.id, await getTestStoryVersionId(story.id), {
    pointConfig: { storyText: story.content, points: [{ id: point.id, text: point.statement }, { id: hidden.id, text: hidden.statement, hidden: true }] },
  });
  const delivery = await createTestDelivery(letter.id, { receiverEmail: users[1].email, receiverProfileId: B.userId });
  const byLink = { kind: 'letter_story', id: story.id, target: 'ru', token: delivery.invitationToken };
  expect((await ask(byLink)).status).toBe(404); // not sent yet
  await sealTestLetter(letter.id);
  expect(MAY).toContain((await ask(byLink)).status);
  const asReader = { kind: 'letter_story', id: story.id, target: 'ru', letter: letter.id };
  expect([MAY.includes((await ask(asReader, token.B)).status), MAY.includes((await ask(asReader, token.A)).status)]).toEqual([true, true]);
  expect((await ask(asReader, token.C)).status).toBe(404);
  expect((await ask({ ...byLink, token: MISSING })).status).toBe(404);
  expect(MAY).toContain((await ask({ kind: 'letter_point', id: point.id, target: 'ru', letter: letter.id }, token.B)).status);
  for (const [to, as] of [[{ letter: letter.id }, token.C], [{ letter: letter.id }, undefined], [{ token: MISSING }, undefined]] as const) {
    for (const [kind, id] of [['letter_story', story.id], ['letter_point', point.id]]) expect(await ask({ kind, id, target: 'ru', ...to }, as), `${kind} ${JSON.stringify(to)}`).toEqual(refusal);
  }
  expect((await ask({ kind: 'letter_point', id: hidden.id, target: 'ru', token: delivery.invitationToken })).status).toBe(404);

  const answer = await createTestStory(B.userId, { content: `Answer ${RUN}`, visibility: 'private' });
  await ok(supabaseAdmin.from('story_points').insert({ story_id: answer.id, point_id: point.id, author_id: B.userId }), 'link the answer');
  await ok(supabaseAdmin.from('letter_point_responses').insert({ delivery_id: delivery.id, point_id: point.id, position: 'agree' }), 'position');
  const reply = { kind: 'letter_reply', id: answer.id, target: 'ru', letter: delivery.id };
  expect(MAY).toContain((await ask(reply, token.A)).status);
  expect((await ask({ kind: 'story', id: answer.id, target: 'ru' }, token.A)).status).toBe(404); // why it has a name of its own
  expect((await ask(reply, token.C)).status).toBe(404);
  expect((await ask(reply)).status).toBe(404);
});

test('an agreement: its two people and its invitation', async () => {
  const made = await createTestAgreement(A.userId, users[1].email, { termsText: `Terms ${RUN}`, invitationToken: crypto.randomUUID(), invitationExpiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  const terms = { kind: 'agreement', id: made.id, target: 'ru' };
  expect(MAY).toContain((await ask(terms, token.A)).status);
  expect((await ask(terms, token.C)).status).toBe(404);
  expect((await ask(terms)).status).toBe(404);
  expect(MAY).toContain((await ask({ ...terms, token: made.invitationToken })).status);
  expect(await ask({ ...terms, token: MISSING })).toEqual(refusal);
});

test('a guest: the chat of their meeting only, and outside a meeting the share of people signed out', async () => {
  const client = anonClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.user || !data.session) throw new Error(`anonymous sign-in: ${error?.message}`);
  const [guest, as] = [data.user.id, data.session.access_token];
  guests.push(guest);
  await ok(client.rpc('guest_enter', { p_name: `Guest ${RUN}`, p_terms_version: 'v2.1' }), 'guest_enter');
  const meet = async (who: SignedIn) => {
    const m = await ok<{ conversation_id: string; code: string }>(who.client.rpc('circle_create', {}), 'circle_create');
    convs.push(m.conversation_id);
    return { ...m, msg: await ok<Row>(who.client.rpc('send_chat_message', { p_conversation: m.conversation_id, p_body: `in ${RUN}` }), 'say') };
  };
  const [mine, other] = [await meet(A), await meet(C)];
  const story = await createTestStory(A.userId, { content: `For guests ${RUN}` });
  expect(await ok(supabaseAdmin.rpc('_held_in_meeting', { p_uid: guest }), 'seat')).toBe(false);
  expect(MAY).toContain((await ask({ kind: 'story', id: story.id, target: 'ru' }, as)).status);
  expect((await supabaseAdmin.from('translation_usage').select('characters').eq('profile_id', guest)).data).toEqual([]); // counted by address

  await ok(client.rpc('circle_ask', { p_code: mine.code }), 'ask');
  await ok(A.client.rpc('circle_let_in', { p_conversation: mine.conversation_id, p_profile: guest }), 'let in');
  expect(await ok(supabaseAdmin.rpc('_held_in_meeting', { p_uid: guest }), 'seat')).toBe(true);
  const said = await ok<Row>(A.client.rpc('send_chat_message', { p_conversation: mine.conversation_id, p_body: `now ${RUN}` }), 'say');
  expect(MAY).toContain((await ask({ kind: 'message', id: said.id, target: 'ru' }, as)).status);
  expect((await supabaseAdmin.from('translation_usage').select('characters').eq('profile_id', guest)).data).toHaveLength(1);
  expect((await ask({ kind: 'message', id: other.msg.id, target: 'ru' }, as)).status).toBe(404);

  // A private point: the one shown in their meeting, not the one shown in another.
  const show = async (who: SignedIn, conversation: string) => {
    const point = await pointOf(who.userId, { statement: `Shown ${conversation.slice(0, 8)} ${RUN}`, visibility: 'private' });
    const card = await ok<Row>(who.client.rpc('send_chat_message', { p_conversation: conversation, p_body: null, p_attachment_kind: 'point', p_attachment_id: point.id }), 'show');
    await ok(supabaseAdmin.from('point_chat_shares').insert({ message_id: card.id, point_id: point.id, conversation_id: conversation, shared_by: who.userId }).select('point_id'), 'share');
    return point.id;
  };
  const [here, there] = [await show(A, mine.conversation_id), await show(C, other.conversation_id)];
  expect(MAY).toContain((await ask({ kind: 'point', id: here, target: 'ru' }, as)).status);
  expect(MAY, 'its own author may').toContain((await ask({ kind: 'point', id: there, target: 'ru' }, token.C)).status);
  expect(await ask({ kind: 'point', id: there, target: 'ru' }, as)).toEqual(await ask({ kind: 'point', id: MISSING, target: 'ru' }, as));
  expect((await ask({ kind: 'point', id: there, target: 'ru' }, as)).status).toBe(404);
});

test('words are never accepted, nor a token that is not one', async () => {
  const story = await createTestStory(A.userId, { content: `Words ${RUN}` });
  expect((await ask({ text: 'translate this', target: 'ru' })).status).toBe(400);
  expect((await ask({ kind: 'story', id: story.id, target: 'xx' })).status).toBe(400);
  expect((await ask({ kind: 'story', id: story.id, target: 'ru' }, 'not-a-token')).status).toBe(401);
});

test('a kept translation is what the next reader gets, and goes when the text changes or is deleted', async () => {
  const text = `Kept ${RUN}`;
  const story = await createTestStory(A.userId, { content: text });
  expect(await keep(story.id, text, 'Сохранено')).toBe(true);
  expect(await ask({ kind: 'story', id: story.id, target: 'ru' })).toEqual({ status: 200, body: { text: 'Сохранено', language: 'en' } });
  expect(await keep(story.id, 'another text', 'x')).toBe(false);

  await ok(A.client.from('stories').update({ content: `${text} changed` }).eq('id', story.id), 'edit');
  expect(await saved(story.id)).toEqual([]);

  expect(await keep(story.id, `${text} changed`, 'Снова')).toBe(true);
  await ok(supabaseAdmin.from('stories').delete().eq('id', story.id), 'delete');
  expect(await saved(story.id)).toEqual([]);

  const point = await pointOf(A.userId, { statement: `Point ${RUN}`, visibility: 'public' });
  expect(await keep(point.id, point.statement, 'Тезис', 'point')).toBe(true);
  expect((await ask({ kind: 'point', id: point.id, target: 'ru' })).body.text).toBe('Тезис');
  await ok(supabaseAdmin.from('points').delete().eq('id', point.id), 'delete point');
  expect(await saved(point.id)).toEqual([]);
});

test('a person has 20,000 characters a day, and gets back what brought no translation', async () => {
  const take = (n: number) => ok<string>(supabaseAdmin.rpc('take_translation_allowance', { p_profile: C.userId, p_ip_hash: null, p_characters: n }), `take ${n}`);
  const used = async () => ((await supabaseAdmin.from('translation_usage').select('characters').eq('profile_id', C.userId)).data ?? []).map((r) => r.characters);
  expect([await take(10_000), await take(9_999), await take(2)]).toEqual(['ok', 'ok', 'day']);
  expect(await used()).toEqual([19_999]); // a refusal counts nothing
  expect([await take(-9_999), await take(2)]).toEqual(['ok', 'ok']);
  expect(await used()).toEqual([10_002]);
  for (const wrong of [0, 10_001]) expect((await refused(supabaseAdmin.rpc('take_translation_allowance', { p_profile: C.userId, p_ip_hash: null, p_characters: wrong }), `take ${wrong}`)).code).toBe('22023');
  expect(await take(-10_000)).toBe('ok'); // TEST's month is shared
});

test('the tables and functions are closed to every client', async () => {
  for (const [who, c] of [['member', A.client], ['signed out', anonClient()]] as const) {
    for (const table of ['content_translations', 'translation_usage']) expect((await refused(c.from(table).select('*'), `${who} reads ${table}`)).code).toBe('42501');
    expect((await refused(c.rpc('take_translation_allowance', { p_profile: A.userId, p_ip_hash: null, p_characters: -5000 }), `${who} gives characters back`)).code).toBe('42501');
    expect((await refused(c.rpc('kept_content_translation', { p_kind: 'story', p_id: MISSING, p_hash: hash('x'), p_target: 'ru', p_translator: TRANSLATOR }), `${who} reads`)).code).toBe('42501');
  }
});
