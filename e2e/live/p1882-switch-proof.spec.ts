/**
 * @file p1882-switch-proof.spec.ts
 * @description P1882: TEST really uses the engine named on the command, through the real path: the app asks TEST's own
 * `call-pass` for a pass, two people join a real group chat's call and hear each other, and the scheduled sweep (not
 * this file) closes what is left on that engine.
 *
 *   node scripts/selfhosted/livekit-switch.mjs self -- npm run test:e2e:switch-proof
 *
 * The switch script holds every TEST slot and runs this inside its hold. On its own it takes a slot and needs the
 * engine named: P1882_ENGINE=self npm run test:e2e:switch-proof.
 * P1882_ENGINE names the engine TEST is EXPECTED to use; any other address in the pass fails.
 *
 * Sweep proof: a room nobody owns is made on the engine with a ten-minute empty timeout, so only our sweep can remove
 * it in the time allowed; and the call itself is ended by the sweep once it has stood empty for two minutes.
 */
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '../helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from '../helpers/test-user';
import { createTestMembership, createTestOrganization } from '../helpers/test-organization';
import { within } from '../helpers/p1688-proof';
import { makeEngine } from '../../supabase/functions/call-pass/engine';
import { callRoomPrefix } from '../../supabase/functions/call-pass/handler';
import { readEngine } from '../../scripts/lib/p1882-engine.mjs';

test.use({
  trace: 'off', video: 'off', screenshot: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});

const RUN = randomUUID().slice(0, 8);
const engine = readEngine();
const api = makeEngine(engine, () => Math.floor(Date.now() / 1000));
const PREFIX = callRoomPrefix('test');

test('TEST uses this engine: a real pass, a call both people hear, and a sweep that closes the rooms', async ({ browser }) => {
  test.setTimeout(12 * 60_000);
  const users: TestUser[] = [];
  const contexts: BrowserContext[] = [];
  let orgId = '';
  let conv = '';
  const orphan = `${PREFIX}${randomUUID()}`;
  const failed: string[] = [];
  const db = async <T,>(what: string, p: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> => {
    const { data, error } = await within(30_000, what, Promise.resolve(p));
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
  };

  try {
    for (const label of ['A', 'B']) users.push(await within(30_000, `creating test user ${label}`, createTestUser({ name: `Switch${label} ${RUN}` })));
    orgId = (await within(30_000, 'creating the organisation', createTestOrganization({ name: `Switch org ${RUN}` }))).id;
    for (const u of users) await within(30_000, 'creating a membership', createTestMembership(orgId, u.user.id));
    const chat = await db('finding the group chat', supabaseAdmin.from('chat_conversations').select('id').eq('org_id', orgId).eq('kind', 'group').maybeSingle());
    conv = chat?.id ?? (await db('making the group chat', supabaseAdmin.from('chat_conversations').insert({ kind: 'group', org_id: orgId }).select('id').single()))!.id;
    await db('turning calls on', supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv).select('id'));

    const rooms = new Set<string>();
    const pages: Page[] = [];
    for (const u of users) {
      const context = await browser.newContext({ permissions: ['microphone', 'camera'], serviceWorkers: 'block' });
      contexts.push(context);
      await context.addInitScript(() => {
        const w = window as unknown as { __pcs: RTCPeerConnection[] };
        w.__pcs = [];
        const Orig = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Orig {
          constructor(...args: ConstructorParameters<typeof RTCPeerConnection>) { super(...args); w.__pcs.push(this); }
        };
      });
      const page = await context.newPage();
      await setTestSession(page, u.email);
      await page.goto('/tree/calls');
      await page.getByTestId('call-chat-id').fill(conv);
      const answer = page.waitForResponse((r) => r.url().includes('/functions/v1/call-pass') && r.request().method() === 'POST', { timeout: 40_000 });
      await page.getByTestId('call-join').click();
      const r = await answer;
      expect(r.status(), 'TEST gave a pass').toBe(200);
      const pass = (await r.json()) as { url: string; token: string };
      // The host is compared, never printed: LiveKit Cloud's stays out of the output.
      expect(new URL(pass.url).hostname === engine.host, `the pass names the ${engine.engine} engine`).toBe(true);
      const claims = JSON.parse(Buffer.from(pass.token.split('.')[1]!, 'base64url').toString('utf8')) as { video: { room: string } };
      rooms.add(claims.video.room);
      await expect(page.getByTestId('call-status')).toHaveAttribute('data-status', 'in-call', { timeout: 40_000 });
      pages.push(page);
    }
    expect(rooms.size, 'both passes are for one room').toBe(1);
    const room = [...rooms][0]!;
    const energy = (p: Page) => p.evaluate(async () => {
      let e = 0;
      for (const pc of (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs) {
        if (pc.connectionState === 'closed') continue;
        for (const s of (await pc.getStats()).values()) if (s.type === 'inbound-rtp' && s.kind === 'audio') e += s.totalAudioEnergy ?? 0;
      }
      return e;
    });
    for (const [i, p] of pages.entries()) await expect.poll(() => energy(p), { timeout: 25_000, message: `${'AB'[i]} hears the other` }).toBeGreaterThan(0);
    expect(await api.listRooms(PREFIX), 'the call has its room on this engine').toContain(room);
    console.log(`P1882 SWITCH pass: ok, both people hear each other on the ${engine.engine} engine`);

    await api.createRoom(orphan, 2, 600);
    // It must be seen in the list first: an engine that lists a new room late would otherwise look like a quick sweep.
    await expect.poll(async () => (await api.listRooms(PREFIX)).includes(orphan), { timeout: 30_000, intervals: [500], message: 'the unowned room is listed' }).toBe(true);
    const madeAt = Date.now();
    for (const p of pages) await p.getByTestId('call-leave').click();
    for (const c of contexts.splice(0)) await within(30_000, 'closing a browser', c.close());

    await expect.poll(async () => (await api.listRooms(PREFIX)).includes(orphan), { timeout: 4 * 60_000, intervals: [5_000], message: 'the sweep deletes a room nobody owns' }).toBe(false);
    console.log(`P1882 SWITCH sweep: ok, deleted the unowned room after ${Math.round((Date.now() - madeAt) / 1000)} s`);
    const callId = room.slice(PREFIX.length);
    const call = () => db('reading the call', supabaseAdmin.from('chat_calls').select('ended_at, end_reason').eq('id', callId).single());
    await expect.poll(async () => (await call())!.end_reason, { timeout: 5 * 60_000, intervals: [5_000], message: 'the sweep ends the empty call' }).toBe('empty');
    expect(await api.listRooms(PREFIX), "the call's room is gone").not.toContain(room);
    const state = await db('reading the sweep', supabaseAdmin.from('chat_call_sweep_state').select('last_ok_at').single());
    expect(Date.parse(state!.last_ok_at as string), 'a sweep succeeded after the call').toBeGreaterThan(madeAt - 60_000);
    console.log('P1882 SWITCH call: ok, ended by the sweep as empty, its room is gone');
  } finally {
    const step = async (what: string, work: () => Promise<unknown>) => { try { await within(30_000, what, work()); } catch (e) { failed.push(`${what}: ${(e as Error).message}`); } };
    for (const c of contexts) await step('closing a browser', () => c.close());
    await step('deleting the unowned room', () => api.deleteRoom(orphan));
    if (conv) await step('turning calls off', () => db('off', supabaseAdmin.from('chat_conversations').update({ calls_enabled: false }).eq('id', conv).select('id')));
    if (orgId) await step('deleting the chats', () => db('chats', supabaseAdmin.from('chat_conversations').delete().eq('org_id', orgId).select('id')));
    if (orgId) await step('deleting the organisation', () => db('org', supabaseAdmin.from('organization').delete().eq('id', orgId).select('id')));
    for (const u of users) await step('deleting a test user', () => deleteTestUser(u.user.id));
    if (failed.length) console.log(`P1882 SWITCH clean-up failed: ${failed.join('; ')}`);
  }
  expect(failed, 'clean-up').toEqual([]);
});
