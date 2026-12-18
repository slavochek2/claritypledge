/**
 * @file p1688-call-pass.spec.ts
 * @description P1688: the deployed `call-pass` edge function end to end against TEST, and the
 * LiveKit service accepting the pass it issues. No browser page. The pass is never printed:
 * every assertion that touches a response body or a token is on a boolean, a status or a decoded
 * claim, so a failing assertion cannot echo a pass or a key.
 *
 * Run: npx playwright test --project=integration e2e/integration/p1688-call-pass.spec.ts
 *
 * P1711 changed two things this file asserts: the engine room is per call (`test-call-<call id>`, not per chat), and
 * a refusal carries its reason. The founder-only period also applies, so A and B are put on the allow list.
 */
import { test, expect } from '@playwright/test';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { isTestProjectUrl } from '../helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from '../helpers/test-organization';
import { signIn, RUN, type SignedIn } from '../helpers/test-chat';
import { hostRefusal } from '../../scripts/lib/p1882-engine.mjs';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';
const PASS_URL = `${SUPABASE_URL}/functions/v1/call-pass`;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

let A: TestUser; // member
let B: TestUser; // other member (blocked in the last case)
let C: TestUser; // outsider
let org: TestOrganization;
let sa: SignedIn;
let sb: SignedIn;
let sc: SignedIn;
let conv = '';
let baseline: { sub: unknown; name: unknown; video: unknown } | null = null;

async function jwtOf(s: SignedIn): Promise<string> {
  const { data } = await s.client.auth.getSession();
  if (!data.session) throw new Error('no session');
  return data.session.access_token;
}

async function callPass(jwt: string | null, body: unknown) {
  const headers: Record<string, string> = { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  const res = await fetch(PASS_URL, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text); } catch { /* leave empty */ }
  return { status: res.status, json };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded claims are read field by field
function decode(token: string): Record<string, any> {
  // A parse error quotes the text it failed on, so the message here carries nothing from the value.
  try {
    return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
  } catch {
    throw new Error('the pass is not a decodable token');
  }
}

async function setSwitch(on: boolean) {
  const { error } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: on }).eq('id', conv);
  if (error) throw new Error(`setSwitch: ${error.message}`);
}

/** Asserts a refusal on booleans and status only; the body is never handed to expect(). */
function expectRefused(r: { status: number; json: Record<string, unknown> }) {
  expect(r.status).toBe(403);
  expect(r.json.error).toBe('refused');
  expect(r.json.reason).toBe('refused');
  expect(Object.keys(r.json).sort()).toEqual(['error', 'reason']);
  expect('token' in r.json).toBe(false);
}

test.beforeAll(async () => {
  // Target guard, before anything is created.
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1688-call-pass: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  A = await createTestUser({ name: `CallA ${RUN}` });
  B = await createTestUser({ name: `CallB ${RUN}` });
  C = await createTestUser({ name: `CallC ${RUN}` });
  org = await createTestOrganization({ name: `Call pass org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  await createTestMembership(org.id, B.user.id);
  {
    const { error } = await supabaseAdmin.from('chat_call_allow').insert([{ user_id: A.user.id }, { user_id: B.user.id }]);
    if (error) throw new Error(`chat_call_allow: ${error.message}`);
  }
  sa = await signIn(A);
  sb = await signIn(B);
  sc = await signIn(C);
  const { data, error } = await sa.client.rpc('start_dm', { p_other: B.user.id });
  if (error || !data) throw new Error(`start_dm: ${error?.message}`);
  const row = data as string | { id?: string; conversation_id?: string };
  conv = (typeof row === 'string' ? row : row.id ?? row.conversation_id) as string;
  if (!conv) throw new Error('could not resolve conversation id');
  // Since P1750 a new chat starts with calls on; tests 1 to 3 are about a chat where they are off.
  await setSwitch(false);
});

/** Since P1711 a one-to-one call gives nobody a pass until it is answered: A rings, B accepts. */
async function answeredCall() {
  const rang = await sa.client.rpc('chat_call_ring', { p_conversation: conv, p_video: false });
  if (rang.error) throw new Error(`chat_call_ring: ${rang.error.message}`);
  const id = (rang.data as { call_id?: string }).call_id;
  const answered = await sb.client.rpc('chat_call_respond', { p_call: id, p_action: 'accept' });
  if (answered.error || (answered.data as { status?: string }).status !== 'answered') throw new Error(`chat_call_respond: ${answered.error?.message ?? JSON.stringify(answered.data)}`);
}

test.afterAll(async () => {
  test.setTimeout(240_000);
  const failures: string[] = [];
  const step = async (name: string, fn: () => PromiseLike<{ error: { message: string } | null } | undefined>) => {
    try {
      const r = await fn();
      if (r && r.error) failures.push(name);
    } catch {
      failures.push(name);
    }
  };
  const ids = [A, B, C].filter(Boolean).map((u) => u.user.id);

  // Every step runs even if an earlier one failed. Supabase deletes return { error } instead of throwing, so each is checked.
  if (ids.length) await step('allow list', () => supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
  if (conv) await step('switch off', async () => setSwitch(false).then(() => ({ error: null })));
  if (ids.length) {
    const list = ids.join(',');
    await step('chat blocks', () => supabaseAdmin.from('chat_blocks').delete().or(`blocker_id.in.(${list}),blocked_id.in.(${list})`));
  }
  // P1711 r3 unlinks a deleted chat's calls instead of deleting them, so this run's calls go first (Opus L-d).
  if (conv) await step('calls', () => supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv));
  if (conv) await step('dm chat', () => supabaseAdmin.from('chat_conversations').delete().eq('id', conv));
  if (org) {
    await step('org chat', () => supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id));
    // Deleting the org row cascades its memberships (P1193: never delete membership rows first).
    await step('org', () => supabaseAdmin.from('organization').delete().eq('id', org.id));
  }
  // deleteTestUser (pool-aware) records its own failures through the helper ledger and throws on setup errors.
  for (const [i, u] of [A, B, C].entries()) {
    if (u) await step(`user ${i + 1}`, () => deleteTestUser(u.user.id));
  }

  if (conv) {
    await step('read back chat', async () => {
      const { data, error } = await supabaseAdmin.from('chat_conversations').select('id, calls_enabled').eq('id', conv).maybeSingle();
      if (error) return { error };
      if (data && data.calls_enabled !== false) return { error: { message: 'switch still on' } };
    });
  }
  if (failures.length) throw new Error(`p1688-call-pass cleanup failed at: ${failures.join(', ')}`);
});

test('0a. no Authorization header is 401 signed_out', async () => {
  const r = await callPass(null, { conversationId: conv });
  // With no Authorization header the platform gateway answers before the function runs, so its body is not ours.
  expect(r.status).toBe(401);
  expect('token' in r.json).toBe(false);
});

test('0a2. a Bearer that is not a user session (the anon key) is 401 signed_out from the function', async () => {
  const r = await callPass(SUPABASE_ANON_KEY, { conversationId: conv });
  expect(r.status).toBe(401);
  expect(r.json.error).toBe('signed_out');
  expect('token' in r.json).toBe(false);
});

test('0b. a member sending a non-UUID conversationId gets 400', async () => {
  const r = await callPass(await jwtOf(sa), { conversationId: 'not-a-uuid' });
  expect(r.status).toBe(400);
  expect(r.json.error).toBe('bad_request');
  expect('token' in r.json).toBe(false);
});

test('1. member of a chat with the switch OFF is refused, no token', async () => {
  expectRefused(await callPass(await jwtOf(sa), { conversationId: conv }));
});

test('2. a person not in the chat is refused with the same body', async () => {
  expectRefused(await callPass(await jwtOf(sc), { conversationId: conv }));
});

test('3. a member cannot turn the switch on through the REST API', async () => {
  const { data, error } = await sa.client.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id');
  expect(error !== null || (data ?? []).length === 0).toBe(true);
  const { data: row } = await supabaseAdmin.from('chat_conversations').select('calls_enabled').eq('id', conv).single();
  expect(row?.calls_enabled).toBe(false);
});

test('4. switch ON by the service role: member gets a correctly scoped pass', async () => {
  await setSwitch(true);
  await answeredCall();
  const r = await callPass(await jwtOf(sa), { conversationId: conv });
  expect(r.status).toBe(200);
  expect(typeof r.json.token).toBe('string');
  expect(typeof r.json.url).toBe('string');

  const { data: prof } = await supabaseAdmin.from('profiles').select('name').eq('id', A.user.id).single();
  const c = decode(r.json.token as string);
  const nowSec = Math.floor(Date.now() / 1000);
  baseline = { sub: c.sub, name: c.name, video: c.video };
  expect(c.sub === A.user.id).toBe(true);
  expect(typeof r.json.callId).toBe('string');
  expect(c.video.room === `test-call-${(r.json.callId as string).toLowerCase()}`).toBe(true);
  expect(c.exp - c.nbf).toBe(300);
  expect(Math.abs(c.nbf - nowSec) <= 60).toBe(true);
  expect(typeof c.iss === 'string' && c.iss.length > 0).toBe(true);
  expect(c.video.roomJoin).toBe(true);
  expect(c.video.canPublish).toBe(true);
  expect(c.video.canSubscribe).toBe(true);
  expect(c.video.canPublishSources).toEqual(['microphone', 'camera', 'screen_share']); // P1780: screen sharing, without its sound
  expect(c.video.canPublishData).toBe(true); // P1799 §1: the recording nudge
  expect(c.video.canUpdateOwnMetadata).toBe(false);
  expect(c.video.roomAdmin).toBeUndefined();
  expect(c.video.roomRecord).toBeUndefined();
  expect(c.video.roomCreate).toBeUndefined();
  expect(Boolean(prof?.name)).toBe(true);
  expect(c.name === prof!.name).toBe(true);
});

test('4b. with the switch ON the outsider is still refused', async () => {
  expectRefused(await callPass(await jwtOf(sc), { conversationId: conv }));
});

test('5. forged room, name and identity in the body change nothing', async () => {
  const r = await callPass(await jwtOf(sa), {
    conversationId: conv, room: 'live-chat-forged', name: 'Forged Name', identity: C.user.id,
  });
  expect(r.status).toBe(200);
  const c = decode(r.json.token as string);
  const b = baseline!;
  expect(c.sub === b.sub).toBe(true);
  expect(c.name === b.name).toBe(true);
  expect(c.video).toEqual(b.video);
});

test('6. the LiveKit engine accepts a fresh pass, and rejects a tampered one', async () => {
  const r = await callPass(await jwtOf(sa), { conversationId: conv });
  expect(r.status).toBe(200);
  const token = r.json.token as string;
  // Only ever send a pass to TEST's own engines (P1882): our server, or LiveKit Cloud's TEST project after a rollback.
  // Anything else, the prod project included, is refused before any fetch.
  // The thrown TypeError carries the raw input, so the message here carries nothing from the value.
  let parsed: URL;
  try {
    parsed = new URL(r.json.url as string);
  } catch {
    throw new Error('the pass carries no valid address');
  }
  expect(parsed.protocol).toBe('wss:');
  expect([hostRefusal('self', parsed.href), hostRefusal('cloud', parsed.href)], 'the pass names one of TEST\'s own engines').toContain(null);
  const origin = `https://${parsed.host}`;
  // The pass rides in the address (the engine's own check works that way), and a failed fetch
  // can quote the address in its error. Catch it and throw a message that names no address.
  const validate = async (t: string) => {
    try {
      return await fetch(`${origin}/rtc/validate?access_token=${encodeURIComponent(t)}`, { redirect: 'manual' });
    } catch {
      throw new Error('p1688-call-pass: the engine validate request failed before any answer');
    }
  };
  const good = await validate(token);

  // The last base64url char of a 256-bit signature has 2 unused bits, so a low-bit change could decode to the
  // same bytes. Flip the alphabet index's high bit (xor 32) so the signature really changes.
  const idx = ALPHABET.indexOf(token.slice(-1));
  expect(idx >= 0).toBe(true);
  const bad = token.slice(0, -1) + ALPHABET[idx ^ 32];
  expect(bad === token).toBe(false);
  const tampered = await validate(bad);
  test.info().annotations.push({ type: 'validate-status', description: `good=${good.status} tampered=${tampered.status}` });
  expect(good.status).toBe(200);
  expect(tampered.status).toBe(401);
});

test('7. a blocked member is refused, switch ON', async () => {
  const { error } = await sa.client.rpc('block_user', { p_other: B.user.id });
  if (error) throw new Error(`block_user: ${error.message}`);
  expectRefused(await callPass(await jwtOf(sb), { conversationId: conv }));
});
