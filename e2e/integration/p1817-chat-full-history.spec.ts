/**
 * @file p1817-chat-full-history.spec.ts
 * @description Integration canary for P1817 (supabase/migrations/20261209101907_p1817_chat_full_history.sql).
 *
 * THE RULE. A current member of a group or event chat reads the chat's whole history (messages, shared
 * points, voice notes); who is a member is unchanged. Unread counts and members_since still start at the
 * join time (the P1545 "never opened" 1, never the history count). Direct messages are unchanged.
 *
 * EVERY ABSENCE HAS A CONTROL (see p1512-chat-read-canary.spec.ts): each "reads nothing" below sits next to
 * the same read through the same path succeeding for a member.
 *
 * Needs the TEST project with the migration applied:
 *   npx playwright test --project=integration e2e/integration/p1817-chat-full-history.spec.ts
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestOrganization, createTestMembership, deleteTestOrganization, type TestOrganization } from '../helpers/test-organization';
import { createTestEvent, deleteTestEvent, type TestEvent } from '../helpers/test-event';
import { createTestPoint, deleteTestPoint } from '../helpers/test-point';
import {
  RUN, signIn, ok, refused, sleep, adminMessages, adminConversation, myChatIds, purgeChatFor, type SignedIn, type Row,
} from '../helpers/test-chat';

test.describe.configure({ mode: 'serial' });

const HOUR = 3_600_000;

const created: TestUser[] = [];
const eventsToClean: TestEvent[] = [];
const orgsToClean: TestOrganization[] = [];
const convsToClean: string[] = [];
const pointIds: string[] = [];
const voicePaths: string[] = [];

async function mk(label: string): Promise<TestUser> {
  const u = await createTestUser({ name: `Hist${label} ${RUN}` });
  created.push(u);
  return u;
}

const send = (s: SignedIn, conv: string, body: string, extra: Record<string, unknown> = {}) =>
  ok<Row>(s.client.rpc('send_chat_message', { p_conversation: conv, p_body: body, ...extra }), `send "${body}"`);

async function visibleIds(s: SignedIn, conv: string): Promise<string[]> {
  const { data, error } = await s.client.from('chat_messages').select('id').eq('conversation_id', conv);
  if (error) throw new Error(`REST select failed: ${error.message}`);
  return (data ?? []).map((r) => r.id as string);
}

type ChatRow = { conversation_id: string; unread_count: number; members_since: string | null };
const chatRow = async (s: SignedIn, conv: string) =>
  (await ok<ChatRow[]>(s.client.rpc('get_my_chats'), 'get_my_chats')).find((r) => r.conversation_id === conv);

type Hit = { message_id: string; conversation_id: string };
const searchHits = async (s: SignedIn, q: string) =>
  (await ok<Hit[]>(s.client.rpc('search_my_messages', { p_query: q }), `search "${q}"`)).map((h) => h.message_id);

async function adminMembershipAcceptedAt(orgId: string, userId: string): Promise<string> {
  const { data, error } = await supabaseAdmin.from('membership').select('accepted_at').eq('org_id', orgId).eq('user_id', userId).single();
  if (error) throw new Error(`membership read: ${error.message}`);
  return data.accepted_at as string;
}

let org: TestOrganization;
let A: TestUser, B: TestUser, C: TestUser;
let sA: SignedIn, sB: SignedIn, sC: SignedIn;
let gconv: string;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  org = await createTestOrganization({ name: `History canary org ${RUN}` });
  orgsToClean.push(org);
  [A, B, C] = await Promise.all([mk('A'), mk('B'), mk('C')]);
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  [sA, sB, sC] = [await signIn(A), await signIn(B), await signIn(C)];
  await myChatIds(sA.client);
  gconv = await adminConversation('group', { org_id: org.id });
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  if (voicePaths.length) await supabaseAdmin.from('chat_voice_purge').delete().in('path', voicePaths);
  await purgeChatFor(created.map((u) => u.user.id), convsToClean);
  for (const e of eventsToClean) await deleteTestEvent(e.id);
  for (const p of pointIds) await deleteTestPoint(p);
  for (const u of created) await deleteTestUser(u.user.id).catch(() => {});
  for (const o of orgsToClean) await deleteTestOrganization(o.id);
});

test('event chat: three registrants joining at different times each read the whole history, including a shared point and a voice note', async () => {
  test.setTimeout(120_000);
  const H = await mk('H');
  const P1 = await mk('P1');
  const P2 = await mk('P2');
  const P3 = await mk('P3');
  const [sH, sP1, sP2, sP3] = [await signIn(H), await signIn(P1), await signIn(P2), await signIn(P3)];

  const ev = await createTestEvent(H.user.id, new Date(Date.now() - 2 * HOUR));
  eventsToClean.push(ev);
  await myChatIds(sH.client);
  const econv = await adminConversation('event', { event_id: ev.id });

  // A private point is readable only through the chat share, so reading it proves the share follows the rule.
  const point = await createTestPoint(H.user.id, { visibility: 'private', statement: `history point ${RUN}` });
  pointIds.push(point.id);
  const shared = await send(sH, econv, `shared point ${RUN}`, { p_attachment_kind: 'point', p_attachment_id: point.id });
  expect(shared.id).toBeTruthy();
  // The share row is written only by clarify_publish (P1631), whose whole drafting flow is not under test here; the
  // service role writes the same row against the real chat message. What is under test is who may READ through it.
  await ok(
    supabaseAdmin.from('point_chat_shares').insert({ message_id: shared.id, point_id: point.id, conversation_id: econv, shared_by: H.user.id }),
    'record the point share',
  );
  // CONTROL: an outsider cannot read the private point through the share.
  const outsider = await signIn(await mk('PX'));
  const outsiderPt = await outsider.client.from('points').select('id').eq('id', point.id);
  expect(outsiderPt.data ?? [], 'control: an outsider does not read the shared private point').toEqual([]);
  const outsiderRest = await outsider.client.from('chat_messages').select('id').eq('conversation_id', econv);
  expect(outsiderRest.error).toBeNull();
  expect(outsiderRest.data, 'an outsider reads no message of the event chat over REST').toEqual([]);

  // A voice note written by the host before anyone registers (the edge function's commit step, service role).
  const clientId = randomUUID();
  const key = `${econv}/${H.user.id}/${clientId}.wav`;
  const voice = await supabaseAdmin.rpc('chat_commit_voice_note', {
    p_uid: H.user.id, p_conversation: econv, p_object_key: key, p_duration_ms: 4200, p_client_id: clientId,
  });
  if (!voice.error) voicePaths.push(key);
  expect(voice.error, `voice note commit in an event chat: ${voice.error?.message}`).toBeNull();
  const voiceId = (voice.data as Row).id;
  await sleep(400);

  const joinAndRead = async (s: SignedIn, u: TestUser) => {
    await ok(s.client.from('event_rsvps').insert({ event_id: ev.id, profile_id: u.user.id }), `${u.name} RSVPs`);
    await sleep(400);
  };

  await joinAndRead(sP1, P1);
  const m1 = await send(sH, econv, `m1-${RUN}`);
  await sleep(400);
  await joinAndRead(sP2, P2);
  const m2 = await send(sH, econv, `m2-${RUN}`);
  await sleep(400);
  await joinAndRead(sP3, P3);

  // CONTROL: the host reads everything.
  const hostSees = await visibleIds(sH, econv);
  expect(hostSees, 'control: host reads m1, m2, the share and the voice note').toEqual(expect.arrayContaining([m1.id, m2.id, shared.id, voiceId]));
  const hostPoint = await sH.client.from('points').select('id').eq('id', point.id);
  expect(hostPoint.data?.map((r) => r.id), 'control: host reads own private point').toEqual([point.id]);

  for (const [label, s, u] of [['P1', sP1, P1], ['P2', sP2, P2], ['P3', sP3, P3]] as const) {
    const seen = await visibleIds(s, econv);
    expect(seen, `${label} reads m1`).toContain(m1.id);
    expect(seen, `${label} reads m2`).toContain(m2.id);
    expect(seen, `${label} reads the shared-point message`).toContain(shared.id);
    expect(seen, `${label} reads the voice note message`).toContain(voiceId);
    const pt = await s.client.from('points').select('id').eq('id', point.id);
    expect(pt.error, `${label} point select`).toBeNull();
    expect(pt.data?.map((r) => r.id), `${label} reads the point shared before joining`).toEqual([point.id]);
    const play = await supabaseAdmin.rpc('chat_voice_playback_target', { p_uid: u.user.id, p_message: voiceId });
    expect(play.error, `${label} voice playback target`).toBeNull();
    expect(play.data, `${label} may play a voice note posted before joining`).toBe(key);
  }

  // CONTROL for the point/voice absence side: a non-member reads neither.
  expect((await sC.client.from('points').select('id').eq('id', point.id)).data, 'outsider does not read the shared private point').toEqual([]);
  expect((await supabaseAdmin.rpc('chat_voice_playback_target', { p_uid: C.user.id, p_message: voiceId })).error?.code, 'outsider cannot play the voice note').toBe('42501');
});

test('group chat: a member accepted later reads earlier messages; an outsider reads nothing and does not have the chat', async () => {
  test.setTimeout(90_000);
  const L = await mk('L');
  const sL = await signIn(L);

  const g1 = await send(sA, gconv, `g1-${RUN}`);
  await sleep(300);
  const g2 = await send(sB, gconv, `g2-${RUN}`);
  await sleep(400);

  await ok(sL.client.from('membership').insert({ org_id: org.id, user_id: L.user.id }), 'L joins the org');
  await sleep(300);

  const lSees = await visibleIds(sL, gconv);
  expect(lSees, 'later member reads g1').toContain(g1.id);
  expect(lSees, 'later member reads g2').toContain(g2.id);
  expect(await myChatIds(sL.client), 'control: the later member has the chat').toContain(gconv);
  expect(await visibleIds(sA, gconv), 'control: an earlier member reads both').toEqual(expect.arrayContaining([g1.id, g2.id]));

  // The outsider C (no membership) through the same paths.
  const cRest = await sC.client.from('chat_messages').select('id').eq('conversation_id', gconv);
  expect(cRest.error).toBeNull();
  expect(cRest.data, 'outsider reads nothing over REST').toEqual([]);
  expect(await myChatIds(sC.client), 'outsider does not have the group chat').not.toContain(gconv);

  // Search covers the whole history for a member (P1817 dropped its since bound); an outsider still finds nothing.
  expect(await searchHits(sL, `g1-${RUN}`), 'the later member finds a message from before joining').toContain(g1.id);
  expect(await searchHits(sA, `g1-${RUN}`), 'control: an earlier member finds it').toContain(g1.id);
  expect(await searchHits(sC, `g1-${RUN}`), 'an outsider finds nothing').toEqual([]);
});

test('unread: a later member sees the P1545 "never opened" 1, not the history; 0 after opening; then only new messages', async () => {
  test.setTimeout(90_000);
  const L3 = await mk('L3');
  const sL3 = await signIn(L3);

  const earlier = (await adminMessages(gconv)).filter((m) => m.thread_root_id === null && m.deleted_at === null);
  expect(earlier.length, 'precondition: at least two earlier messages by others').toBeGreaterThanOrEqual(2);

  await sleep(300);
  await ok(sL3.client.from('membership').insert({ org_id: org.id, user_id: L3.user.id }), 'L3 joins the org');
  await sleep(300);
  const acceptedAt = await adminMembershipAcceptedAt(org.id, L3.user.id);

  const first = await chatRow(sL3, gconv);
  expect(first, 'the group is in L3\'s list').toBeTruthy();
  expect(first!.unread_count, 'the never-opened 1').toBe(1);
  expect(first!.unread_count, 'strictly less than the history').toBeLessThan(earlier.length);
  expect(new Date(first!.members_since!).getTime(), 'members_since is the membership accepted_at').toBe(new Date(acceptedAt).getTime());

  await ok(sL3.client.rpc('mark_chat_read', { p_conversation: gconv }), 'L3 opens the chat');
  expect((await chatRow(sL3, gconv))!.unread_count, 'zero once opened').toBe(0);

  await sleep(400);
  await send(sA, gconv, `after-1-${RUN}`);
  await send(sB, gconv, `after-2-${RUN}`);
  expect((await chatRow(sL3, gconv))!.unread_count, 'only the two new messages count').toBe(2);

  // Leaving (same actor): REST empty, list empty; control: another member still reads.
  await ok(sL3.client.from('membership').delete().eq('org_id', org.id).eq('user_id', L3.user.id), 'L3 leaves');
  expect((await visibleIds(sA, gconv)).length, 'control: a remaining member still reads the history').toBeGreaterThanOrEqual(earlier.length);
  const afterLeave = await sL3.client.from('chat_messages').select('id').eq('conversation_id', gconv);
  expect(afterLeave.error).toBeNull();
  expect(afterLeave.data, 'after leaving, REST returns nothing').toEqual([]);
  expect(await myChatIds(sL3.client), 'after leaving, the chat is gone from the list').not.toContain(gconv);
});

test('leaving: a member who leaves reads nothing of the history at once', async () => {
  test.setTimeout(90_000);
  const Q = await mk('Q');
  const sQ = await signIn(Q);
  await ok(sQ.client.from('membership').insert({ org_id: org.id, user_id: Q.user.id }), 'Q joins the org');
  await sleep(300);
  expect((await visibleIds(sQ, gconv)).length, 'control: Q reads the history while a member').toBeGreaterThanOrEqual(2);
  expect(await myChatIds(sQ.client), 'control: Q lists the chat').toContain(gconv);
  const anchor = await send(sA, gconv, `leave-anchor-${RUN}`);
  expect(await searchHits(sQ, `leave-anchor-${RUN}`), 'control: Q finds it by search while a member').toContain(anchor.id);

  await ok(sQ.client.from('membership').delete().eq('org_id', org.id).eq('user_id', Q.user.id), 'Q leaves');
  expect(await searchHits(sQ, `leave-anchor-${RUN}`), 'after leaving, search finds nothing').toEqual([]);
  const rest = await sQ.client.from('chat_messages').select('id').eq('conversation_id', gconv);
  expect(rest.error).toBeNull();
  expect(rest.data, 'REST returns []').toEqual([]);
  expect(await myChatIds(sQ.client), 'get_my_chats no longer lists it').not.toContain(gconv);
  expect((await visibleIds(sB, gconv)).length, 'control: another member still reads').toBeGreaterThanOrEqual(2);
});

test('late registrant: an RSVP after the grace window reads nothing, even messages sent before it', async () => {
  test.setTimeout(90_000);
  const H = await mk('HL');
  const R = await mk('RL');
  const [sH, sR] = [await signIn(H), await signIn(R)];
  const ev = await createTestEvent(H.user.id, new Date(Date.now() - 13 * HOUR));
  eventsToClean.push(ev);
  await myChatIds(sH.client);
  const econv = await adminConversation('event', { event_id: ev.id });
  const x1 = await send(sH, econv, `late-1-${RUN}`);
  await sleep(300);
  await ok(sR.client.from('event_rsvps').insert({ event_id: ev.id, profile_id: R.user.id }), 'R RSVPs after the window');
  await sleep(300);
  const x2 = await send(sH, econv, `late-2-${RUN}`);

  expect(await visibleIds(sH, econv), 'control: the host reads both').toEqual(expect.arrayContaining([x1.id, x2.id]));
  const rest = await sR.client.from('chat_messages').select('id').eq('conversation_id', econv);
  expect(rest.error).toBeNull();
  expect(rest.data, 'a late registrant reads nothing').toEqual([]);
  expect(await myChatIds(sR.client), 'and does not have the chat').not.toContain(econv);
  expect(await searchHits(sH, `late-1-${RUN}`), 'control: the host finds it by search').toContain(x1.id);
  expect(await searchHits(sR, `late-1-${RUN}`), 'a late registrant finds nothing by search').toEqual([]);
});

test('edit/delete: after cancel and re-register inside the grace window, a member edits and deletes their own old message', async () => {
  test.setTimeout(90_000);
  const H = await mk('HE');
  const P = await mk('PE');
  const [sH, sP] = [await signIn(H), await signIn(P)];
  const ev = await createTestEvent(H.user.id, new Date(Date.now() - 2 * HOUR));
  eventsToClean.push(ev);
  await myChatIds(sH.client);
  const econv = await adminConversation('event', { event_id: ev.id });

  await ok(sP.client.from('event_rsvps').insert({ event_id: ev.id, profile_id: P.user.id }), 'P RSVPs');
  await sleep(300);
  const mx = await send(sP, econv, `mx-${RUN}`);
  await sleep(300);

  await ok(sP.client.from('event_rsvps').delete().eq('event_id', ev.id).eq('profile_id', P.user.id), 'P cancels');
  // CONTROL (refusal): while cancelled P is not a member.
  await refused(sP.client.rpc('edit_chat_message', { p_message: mx.id, p_body: `edited-cancelled-${RUN}` }), 'edit while cancelled');
  expect((await adminMessages(econv)).find((m) => m.id === mx.id)?.body, 'refused edit changed nothing').toBe(`mx-${RUN}`);

  await sleep(300);
  await ok(sP.client.from('event_rsvps').insert({ event_id: ev.id, profile_id: P.user.id }), 'P registers again');
  await sleep(300);

  await ok(sP.client.rpc('edit_chat_message', { p_message: mx.id, p_body: `edited-${RUN}` }), 'edit after re-registering');
  expect((await adminMessages(econv)).find((m) => m.id === mx.id)?.body).toBe(`edited-${RUN}`);
  await ok(sP.client.rpc('delete_chat_message', { p_message: mx.id }), 'delete after re-registering');
  expect((await adminMessages(econv)).find((m) => m.id === mx.id)?.deleted_at, 'message is deleted').toBeTruthy();
});

test('surface: _chat_joined_at is internal and not callable by an authenticated client', async () => {
  // CONTROL: the function exists and answers for a member through the service role.
  const truth = await supabaseAdmin.rpc('_chat_joined_at', { p_conversation: gconv, p_uid: A.user.id });
  expect(truth.error, `control: service role calls _chat_joined_at: ${truth.error?.message}`).toBeNull();
  expect(truth.data, 'control: a member has a join time').not.toBeNull();
  await refused(sA.client.rpc('_chat_joined_at', { p_conversation: gconv, p_uid: A.user.id }), 'authenticated calls _chat_joined_at');
});

test('direct messages are unchanged: both sides read each other, access starts at -infinity', async () => {
  test.setTimeout(60_000);
  await createTestMembership(org.id, C.user.id);
  const dm = await ok<string>(sA.client.rpc('start_dm', { p_other: C.user.id }), 'A starts a dm with C');
  convsToClean.push(dm);
  const a1 = await send(sA, dm, `dm-a-${RUN}`);
  const c1 = await send(sC, dm, `dm-c-${RUN}`);
  expect((await visibleIds(sA, dm)).sort(), 'A reads both').toEqual([a1.id, c1.id].sort());
  expect((await visibleIds(sC, dm)).sort(), 'C reads both').toEqual([a1.id, c1.id].sort());

  const self = await ok<unknown>(sA.client.rpc('chat_access_since', { p_conversation: dm, p_uid: A.user.id }), 'A asks about self');
  console.log(`[p1817] chat_access_since on a dm returned: ${JSON.stringify(self)}`);
  expect(String(self), 'a dm side reads from -infinity').toBe('-infinity');
  const gself = await ok<unknown>(sA.client.rpc('chat_access_since', { p_conversation: gconv, p_uid: A.user.id }), 'A asks about the group');
  expect(String(gself), 'a group member now reads from -infinity too').toBe('-infinity');
});
