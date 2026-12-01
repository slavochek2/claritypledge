/**
 * @file p1556-contact-code.spec.ts
 * @description Server rules for personal contact codes (supabase/migrations/20261106100000_p1556_contact_codes.sql).
 *
 * THE INVARIANTS (spec P1556): starting a 1:1 is decided on the server; a token is readable only by its owner; a reset
 * code stops starting new chats at once while existing chats stay; block wins over a code in both directions; and a
 * stranger cannot tell blocked from invalid. Every refusal is paired with a control that succeeds where it should.
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { RUN, signIn, anonClient, ok, refused, myChatIds, purgeChatFor, type SignedIn } from '../helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const created: TestUser[] = [];
async function mk(label: string): Promise<TestUser> {
  const u = await createTestUser({ name: `Code${label} ${RUN}` });
  created.push(u);
  return u;
}

// A owns the code. B, C, D, E share nothing with A (no group, event or agreement).
let A: TestUser, B: TestUser, C: TestUser, D: TestUser, E: TestUser;
let sA: SignedIn, sB: SignedIn, sC: SignedIn, sD: SignedIn, sE: SignedIn;
let token: string;

const myCode = (s: SignedIn) => ok<string>(s.client.rpc('get_my_contact_code'), 'read own code');
const redeem = (s: SignedIn, t: string) => s.client.rpc('redeem_contact_code', { p_token: t });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  [A, B, C, D, E] = await Promise.all([mk('A'), mk('B'), mk('C'), mk('D'), mk('E')]);
  [sA, sB, sC, sD, sE] = await Promise.all([signIn(A), signIn(B), signIn(C), signIn(D), signIn(E)]);
  token = await myCode(sA);
});

test.afterAll(async () => {
  test.setTimeout(240_000);
  const ids = created.map((u) => u.user.id);
  await supabaseAdmin.from('contact_code_redemptions').delete().in('owner_id', ids);
  await purgeChatFor(ids);
  for (const u of created) await deleteTestUser(u.user.id);
});

test('a token is 128 bits, stable, and readable only by its owner', async () => {
  expect(token).toMatch(/^[0-9a-f]{32}$/);
  expect(await myCode(sA)).toBe(token);
  // Direct table reads: refused or empty for everyone but the service role, which is the control.
  for (const [who, client] of [['B', sB.client], ['anon', anonClient()]] as const) {
    const { data } = await client.from('contact_codes').select('token');
    expect(data ?? [], `${who} must not read any token`).toHaveLength(0);
  }
  const { data: admin } = await supabaseAdmin.from('contact_codes').select('token').eq('profile_id', A.user.id);
  expect(admin?.[0]?.token).toBe(token);
});

test('signed out, a valid code shows only the owner name; an invalid one shows nothing', async () => {
  const anon = anonClient();
  const rows = await ok<Array<Record<string, unknown>>>(anon.rpc('lookup_contact_code', { p_token: token }), 'anon lookup');
  expect(rows).toHaveLength(1);
  expect(Object.keys(rows[0]).sort()).toEqual(['avatar_color', 'avatar_url', 'name']);
  const { data: prof } = await supabaseAdmin.from('profiles').select('name').eq('id', A.user.id).single();
  expect(rows[0].name).toBe(prof?.name);
  expect(await ok<unknown[]>(anon.rpc('lookup_contact_code', { p_token: 'f'.repeat(32) }), 'anon bad lookup')).toHaveLength(0);
  // Signed out, nothing but the lookup is reachable.
  await refused(anon.rpc('redeem_contact_code', { p_token: token }), 'anon redeem');
  await refused(anon.rpc('get_my_contact_code'), 'anon read code');
  await refused(anon.rpc('reset_my_contact_code'), 'anon reset');
  const { data: led } = await anon.from('contact_code_redemptions').select('id');
  expect(led ?? []).toHaveLength(0);
  // A signed-in person blocked by the owner sees nothing, exactly as for a made-up code.
  await ok(sA.client.rpc('block_user', { p_other: E.user.id }), 'A blocks E');
  expect(await ok<unknown[]>(sE.client.rpc('lookup_contact_code', { p_token: token }), 'blocked lookup')).toHaveLength(0);
  await ok(sA.client.rpc('unblock_user', { p_other: E.user.id }), 'A unblocks E');
  expect(await ok<unknown[]>(sE.client.rpc('lookup_contact_code', { p_token: token }), 'unblocked lookup')).toHaveLength(1);
});

test('a stranger opening the code gets a 1:1 with the owner, and opening it again returns the same chat', async () => {
  // Control: the ordinary path still refuses these two, so the code is what lets B in.
  await refused(sB.client.rpc('start_dm', { p_other: A.user.id }), 'B start_dm without a connection');
  const conv = await ok<string>(redeem(sB, token), 'B redeems A code');
  expect(await ok<string>(redeem(sB, token), 'B redeems again')).toBe(conv);
  expect(await myChatIds(sA.client)).toContain(conv);
  expect(await myChatIds(sB.client)).toContain(conv);
  const { count } = await supabaseAdmin.from('contact_code_redemptions').select('id', { count: 'exact', head: true }).eq('owner_id', A.user.id);
  expect(count).toBe(1);
});

test('opening your own code is refused with its own reason', async () => {
  const err = await refused(redeem(sA, token), 'A redeems own code');
  expect(err.message).toContain('contact code: own code');
});

test('reset: the old code starts nothing, the new one works, and an existing chat stays', async () => {
  const bChat = await ok<string>(redeem(sB, token), 'B chat before reset');
  const fresh = await ok<string>(sA.client.rpc('reset_my_contact_code'), 'A resets');
  expect(fresh).not.toBe(token);
  const err = await refused(redeem(sC, token), 'C redeems the OLD code');
  expect(err.message).toContain('contact code: not available');
  expect(await myChatIds(sB.client)).toContain(bChat);
  await ok<string>(redeem(sC, fresh), 'C redeems the NEW code');
  token = fresh;
});

test('block wins in both directions, with the same message as an invalid code', async () => {
  const invalid = await refused(redeem(sD, 'e'.repeat(32)), 'D redeems a made-up code');
  await ok(sA.client.rpc('block_user', { p_other: D.user.id }), 'A blocks D');
  const ownerBlocked = await refused(redeem(sD, token), 'D redeems after A blocked D');
  expect(ownerBlocked.message).toBe(invalid.message);
  await ok(sA.client.rpc('unblock_user', { p_other: D.user.id }), 'A unblocks D');
  await ok(sD.client.rpc('block_user', { p_other: A.user.id }), 'D blocks A');
  const scannerBlocked = await refused(redeem(sD, token), 'D redeems after D blocked A');
  expect(scannerBlocked.message).toBe(invalid.message);
  await ok(sD.client.rpc('unblock_user', { p_other: A.user.id }), 'D unblocks A');
  // Control: with no block, D gets in.
  await ok<string>(redeem(sD, token), 'D redeems with no block');
});

test('the owner-side limit pauses a code after 20 new chats in a day', async () => {
  const { data: conv } = await supabaseAdmin.from('chat_conversations').select('id').eq('kind', 'dm').eq('created_by', B.user.id).limit(1);
  const convId = conv?.[0]?.id as string;
  const { count: already } = await supabaseAdmin.from('contact_code_redemptions').select('id', { count: 'exact', head: true }).eq('owner_id', A.user.id);
  const filler = Array.from({ length: 20 - (already ?? 0) }, () => ({ owner_id: A.user.id, redeemer_id: B.user.id, conversation_id: convId }));
  if (filler.length) await supabaseAdmin.from('contact_code_redemptions').insert(filler);
  const err = await refused(redeem(sE, token), 'E redeems a paused code');
  expect(err.message).toContain('contact code: paused');
  // An existing chat still opens past the limit (B already has one).
  await ok<string>(redeem(sB, token), 'B reopens past the limit');
});

test('an agent account has no code and cannot be reached by one', async () => {
  const F = await mk('F');
  const sF = await signIn(F);
  const fToken = await myCode(sF); // made while F is still a person
  // Control first: while F is a person, F's code works (C has no chat with F yet).
  await ok<string>(redeem(sC, fToken), 'C redeems F code while F is a person');
  // An agent row cannot be deleted directly (trg_guard_agent_account_delete, P1104); deleting F in afterAll cascades it.
  const { error: insErr } = await supabaseAdmin.from('agent_accounts').insert({ profile_id: F.user.id, subject_key: `p1556-${RUN}`, operator_name: 'P1556 test' });
  expect(insErr).toBeNull();
  {
    const err = await refused(sF.client.rpc('get_my_contact_code'), 'agent reads a code');
    expect(err.message).toContain('contact code: not available');
    await refused(sF.client.rpc('reset_my_contact_code'), 'agent resets a code');
    expect(await ok<unknown[]>(anonClient().rpc('lookup_contact_code', { p_token: fToken }), 'anon looks up the agent code')).toHaveLength(0);
    const r = await refused(redeem(sE, fToken), 'E redeems the agent code');
    expect(r.message).toContain('contact code: not available');
  }
});

test('exact handle finds a profile; legacy can_message_profile stays UUID-scoped; blocked people are not found', async () => {
  const found = await ok<Array<{ id: string; can_message: boolean }>>(sB.client.rpc('find_profile_by_handle', { p_handle: `@${A.slug.toUpperCase()}` }), 'B finds A by @handle');
  expect(found[0]?.id).toBe(A.user.id);
  expect(found[0]?.can_message).toBe(true); // B has a 1:1 with A
  const none = await ok<Array<{ id: string; can_message: boolean }>>(sE.client.rpc('find_profile_by_handle', { p_handle: A.slug }), 'E finds A');
  expect(none[0]?.can_message).toBe(false); // P1751 client-safe: legacy can_message stays UUID-path eligibility
  expect(await ok<boolean>(sE.client.rpc('can_message_profile', { p_other: A.user.id }), 'legacy can_message_profile on stranger')).toBe(false);
  expect(await ok<boolean>(sE.client.rpc('can_message_by_handle', { p_handle: A.slug, p_expected: A.user.id }), 'E can_message_by_handle A')).toBe(true);
  expect(await ok<boolean>(sE.client.rpc('can_message_by_handle', { p_handle: A.slug, p_expected: B.user.id }), 'mismatched expected UUID')).toBe(false);
  expect(await ok<unknown[]>(sB.client.rpc('find_profile_by_handle', { p_handle: A.slug.slice(0, -2) }), 'partial handle')).toHaveLength(0);
  await ok(sA.client.rpc('block_user', { p_other: E.user.id }), 'A blocks E');
  expect(await ok<unknown[]>(sE.client.rpc('find_profile_by_handle', { p_handle: A.slug }), 'E finds A after block')).toHaveLength(0);
  expect(await ok<boolean>(sE.client.rpc('can_message_by_handle', { p_handle: A.slug, p_expected: A.user.id }), 'blocked can_message_by_handle')).toBe(false);
  await ok(sA.client.rpc('unblock_user', { p_other: E.user.id }), 'A unblocks E');
});

test('P1751: start_dm_by_handle starts a 1:1 with a stranger, binds UUID, enforces blocks/agents/self, and keeps start_dm UUID-scoped', async () => {
  const G = await mk('G');
  const H = await mk('H');
  const sG = await signIn(G);
  const sH = await signIn(H);

  // Control: start_dm(stranger UUID) still fails closed.
  await refused(sG.client.rpc('start_dm', { p_other: H.user.id }), 'G start_dm(H uuid) refused');

  // Uniform refusal across unknown handle, mismatched expected UUID, and blocked target.
  const unknownErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: `no-such-${RUN}`, p_expected: H.user.id }), 'unknown handle');
  const mismatchErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: H.slug, p_expected: A.user.id }), 'mismatched UUID');
  expect(mismatchErr.message).toBe(unknownErr.message);

  // Self refusal carries its own code/message.
  const selfErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: G.slug, p_expected: G.user.id }), 'self handle');
  expect(selfErr.message).toContain('chat: choose another person');

  // Block symmetry (both directions) yields the same refusal as unknown handle.
  await ok(sH.client.rpc('block_user', { p_other: G.user.id }), 'H blocks G');
  const blockedErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: `@${H.slug}`, p_expected: H.user.id }), 'G blocked by H');
  expect(blockedErr.message).toBe(unknownErr.message);
  await ok(sH.client.rpc('unblock_user', { p_other: G.user.id }), 'H unblocks G');

  await ok(sG.client.rpc('block_user', { p_other: H.user.id }), 'G blocks H');
  const blockerErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: H.slug, p_expected: H.user.id }), 'G blocked H');
  expect(blockerErr.message).toBe(unknownErr.message);
  await ok(sG.client.rpc('unblock_user', { p_other: H.user.id }), 'G unblocks H');

  // Happy path: @handle with whitespace + uppercase starts DM and writes created_by = G.
  const dmId = await ok<string>(sG.client.rpc('start_dm_by_handle', { p_handle: `  @${H.slug.toUpperCase()}  `, p_expected: H.user.id }), 'G starts DM with H by handle');
  expect(await ok<string>(sG.client.rpc('start_dm_by_handle', { p_handle: H.slug, p_expected: H.user.id }), 'reopen same DM')).toBe(dmId);
  const { data: row } = await supabaseAdmin.from('chat_conversations').select('created_by').eq('id', dmId).single();
  expect(row?.created_by).toBe(G.user.id);
  expect(await myChatIds(sG.client)).toContain(dmId);
  expect(await myChatIds(sH.client)).toContain(dmId);

  // Blocking after DM exists still refuses reopen via start_dm_by_handle.
  await ok(sH.client.rpc('block_user', { p_other: G.user.id }), 'H blocks G after DM');
  const reopenBlocked = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: H.slug, p_expected: H.user.id }), 'blocked reopen by handle');
  expect(reopenBlocked.message).toBe(unknownErr.message);
  await ok(sH.client.rpc('unblock_user', { p_other: G.user.id }), 'H unblocks G after DM');

  // Agent exclusion: once H becomes an agent, even the existing DM cannot be reopened and H disappears from discovery.
  const { error: agErr } = await supabaseAdmin.from('agent_accounts').insert({ profile_id: H.user.id, subject_key: `p1751-ag-${RUN}`, operator_name: 'P1751 test' });
  expect(agErr).toBeNull();
  expect(await ok<unknown[]>(sG.client.rpc('find_profile_by_handle', { p_handle: H.slug }), 'agent hidden from find_profile_by_handle')).toHaveLength(0);
  expect(await ok<boolean>(sG.client.rpc('can_message_by_handle', { p_handle: H.slug, p_expected: H.user.id }), 'agent can_message_by_handle false')).toBe(false);
  expect(await ok<boolean>(sG.client.rpc('can_message_profile', { p_other: H.user.id }), 'agent can_message_profile false even with existing DM')).toBe(false);
  const agHandleErr = await refused(sG.client.rpc('start_dm_by_handle', { p_handle: H.slug, p_expected: H.user.id }), 'start_dm_by_handle agent target');
  expect(agHandleErr.message).toBe(unknownErr.message);
  await refused(sG.client.rpc('start_dm', { p_other: H.user.id }), 'start_dm agent target even with existing DM');
  await refused(sH.client.rpc('start_dm_by_handle', { p_handle: G.slug, p_expected: G.user.id }), 'agent caller start_dm_by_handle');
  await refused(sH.client.rpc('start_dm', { p_other: G.user.id }), 'agent caller start_dm');
});

test('P1751: admin is findable in search_chat_people with Clarity Pledge label, priority 1 beats 4, and blocks win', async () => {
  const { data: adminRow } = await supabaseAdmin.from('profiles').select('id, name, slug').eq('is_admin', true).maybeSingle();
  test.skip(!adminRow, 'TEST DB has no seeded is_admin profile');
  if (!adminRow) return;

  const U = await mk('Adm');
  const sU = await signIn(U);
  const namePrefix = adminRow.name.split(/\s+/)[0]!;

  try {
    const found = await ok<Array<{ profile_id: string; shared: string }>>(
      sU.client.rpc('search_chat_people', { p_query: namePrefix }),
      'U searches admin by name',
    );
    const hit = found.find((r) => r.profile_id === adminRow.id);
    expect(hit).toBeTruthy();
    expect(hit?.shared).toBe('Clarity Pledge');

    // start_dm(admin) succeeds without a prior shared group/event/partnership.
    const adminDm = await ok<string>(sU.client.rpc('start_dm', { p_other: adminRow.id }), 'U starts DM with admin');
    expect(adminDm).toMatch(/^[0-9a-f-]+$/);

    // Active Clarity Partner beats priority 4 ('Clarity Pledge').
    const { data: ag, error: agErr } = await supabaseAdmin
      .from('clarity_agreements')
      .insert({
        creator_profile_id: U.user.id,
        partner_profile_id: adminRow.id,
        partner_email: `p1751-admin-partner-${RUN}@test.invalid`,
        terms_text: 'p1751 admin priority fixture',
        visibility: 'private',
        status: 'active',
        invitation_token: `p1751-${RUN}`,
        invitation_expires_at: new Date(Date.now() + 7 * 864e5).toISOString(),
      })
      .select('id')
      .single();
    expect(agErr).toBeNull();
    try {
      const asPartner = await ok<Array<{ profile_id: string; shared: string }>>(
        sU.client.rpc('search_chat_people', { p_query: namePrefix }),
        'U searches admin while partner',
      );
      expect(asPartner.find((r) => r.profile_id === adminRow.id)?.shared).toBe('Clarity Partner');
    } finally {
      if (ag?.id) await supabaseAdmin.from('clarity_agreements').delete().eq('id', ag.id);
    }

    // Blocking hides the admin and refuses both start_dm and start_dm_by_handle.
    await ok(sU.client.rpc('block_user', { p_other: adminRow.id }), 'U blocks admin');
    const hidden = await ok<Array<{ profile_id: string }>>(sU.client.rpc('search_chat_people', { p_query: namePrefix }), 'blocked admin hidden');
    expect(hidden.some((r) => r.profile_id === adminRow.id)).toBe(false);
    await refused(sU.client.rpc('start_dm', { p_other: adminRow.id }), 'blocked start_dm admin');
    await refused(sU.client.rpc('start_dm_by_handle', { p_handle: adminRow.slug, p_expected: adminRow.id }), 'blocked start_dm_by_handle admin');
    await ok(sU.client.rpc('unblock_user', { p_other: adminRow.id }), 'U unblocks admin');
  } finally {
    await supabaseAdmin.from('chat_blocks').delete().or(`blocker_id.eq.${U.user.id},blocked_id.eq.${U.user.id}`);
  }
});

test('P1751: shared 20/24h cap applies across start_dm_by_handle and ACLs block anon and internal helpers', async () => {
  const Cap = await mk('Cap');
  const sCap = await signIn(Cap);
  const T1 = await mk('CapT1');
  const T2 = await mk('CapT2');

  // 1st real DM via start_dm_by_handle, then 19 filler DMs created_by Cap (dm_user_b NULL per chat_conversations_shape) -> 20 total.
  const firstDm = await ok<string>(sCap.client.rpc('start_dm_by_handle', { p_handle: T1.slug, p_expected: T1.user.id }), 'Cap starts 1st DM by handle');
  const filler = Array.from({ length: 19 }, () => ({ kind: 'dm', dm_user_a: Cap.user.id, dm_user_b: null, created_by: Cap.user.id }));
  const { data: inserted, error: fillErr } = await supabaseAdmin.from('chat_conversations').insert(filler).select('id');
  expect(fillErr).toBeNull();
  try {
    // 21st new DM via start_dm_by_handle AND via redeem_contact_code BOTH trip the shared 20/24h cap (54000).
    const capErr = await refused(sCap.client.rpc('start_dm_by_handle', { p_handle: T2.slug, p_expected: T2.user.id }), '21st DM by handle refused');
    expect(capErr.message).toContain('too many new conversations today');
    const sT2 = await signIn(T2);
    const t2Code = await myCode(sT2);
    const codeCapErr = await refused(redeem(sCap, t2Code), '21st DM by contact code also trips shared cap');
    expect(codeCapErr.message).toContain('too many new conversations today');
    // Reopening an existing DM succeeds past the cap.
    expect(await ok<string>(sCap.client.rpc('start_dm_by_handle', { p_handle: T1.slug, p_expected: T1.user.id }), 'reopen T1 past cap')).toBe(firstDm);
  } finally {
    const fIds = (inserted ?? []).map((r) => r.id);
    if (fIds.length) await supabaseAdmin.from('chat_conversations').delete().in('id', fIds);
  }

  // Case-variant slug collision (count > 1 on lower(btrim(slug))) fails closed on all three handle RPCs.
  const dupSlug = `p1751-dup-${RUN}`;
  const { error: u1Err } = await supabaseAdmin.from('profiles').update({ slug: dupSlug }).eq('id', T1.user.id);
  const { error: u2Err } = await supabaseAdmin.from('profiles').update({ slug: dupSlug.toUpperCase() }).eq('id', T2.user.id);
  expect(u1Err).toBeNull();
  expect(u2Err).toBeNull();
  try {
    expect(await ok<unknown[]>(sCap.client.rpc('find_profile_by_handle', { p_handle: dupSlug }), 'ambiguous find_profile_by_handle')).toHaveLength(0);
    expect(await ok<boolean>(sCap.client.rpc('can_message_by_handle', { p_handle: dupSlug, p_expected: T1.user.id }), 'ambiguous can_message_by_handle T1')).toBe(false);
    expect(await ok<boolean>(sCap.client.rpc('can_message_by_handle', { p_handle: dupSlug, p_expected: T2.user.id }), 'ambiguous can_message_by_handle T2')).toBe(false);
    await refused(sCap.client.rpc('start_dm_by_handle', { p_handle: dupSlug, p_expected: T1.user.id }), 'ambiguous start_dm_by_handle T1');
    await refused(sCap.client.rpc('start_dm_by_handle', { p_handle: dupSlug, p_expected: T2.user.id }), 'ambiguous start_dm_by_handle T2');
  } finally {
    await supabaseAdmin.from('profiles').update({ slug: T1.slug }).eq('id', T1.user.id);
    await supabaseAdmin.from('profiles').update({ slug: T2.slug }).eq('id', T2.user.id);
  }

  // ACLs: anon refused on all new RPCs; authenticated refused on internal helpers.
  const anon = anonClient();
  await refused(anon.rpc('start_dm_by_handle', { p_handle: T2.slug, p_expected: T2.user.id }), 'anon start_dm_by_handle');
  await refused(anon.rpc('can_message_by_handle', { p_handle: T2.slug, p_expected: T2.user.id }), 'anon can_message_by_handle');
  await refused(anon.rpc('find_profile_by_handle', { p_handle: T2.slug }), 'anon find_profile_by_handle');
  await refused(sCap.client.rpc('_normalize_chat_handle', { p_input: T2.slug }), 'authenticated cannot call _normalize_chat_handle');
  await refused(sCap.client.rpc('_chat_dm_for_share', { p_from: Cap.user.id, p_to: T2.user.id }), 'authenticated cannot call _chat_dm_for_share');
});
