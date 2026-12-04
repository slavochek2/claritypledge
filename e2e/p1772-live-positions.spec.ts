/**
 * @file p1772-live-positions.spec.ts
 *
 * P1772, the real UI on the real backend:
 *   1. A public point shared in a 1:1 by B shows B's position on A's screen: "No position" first, then B sets, changes and
 *      removes it, and A sees each within 5 s with no reload (Realtime, the app's own delivery).
 *   2. Realtime row security: a signed-in outsider gets no INSERT/UPDATE for a private point's position, and for its removal
 *      only an opaque row id; the same outsider DOES get the public point's events (the control).
 */
import { test, expect as baseExpect, type BrowserContext, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { supabaseAdmin } from './helpers/supabase-admin';
import { purgeChatFor, signIn, fireUntil, RUN } from './helpers/test-chat';
import { createTestPoint, createTestPosition, deleteTestPoint } from './helpers/test-point';

const expect = baseExpect.configure({ timeout: 30_000 });
/** The spec's bar: a shown change arrives within 5 seconds. */
const LIVE_MS = 5_000;

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

let a: TestUser;
let b: TestUser;
let c: TestUser;
let org: TestOrganization;
let ctxA: BrowserContext;
let pageA: Page;
let dmId = '';
let publicPointId = '';
let privatePointId = '';
const cleanup: Array<() => Promise<unknown>> = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  a = await createTestUser({ name: `Alicelive ${RUN}` });
  b = await createTestUser({ name: `Boblive ${RUN}` });
  c = await createTestUser({ name: `Outsider ${RUN}` });
  org = await createTestOrganization({ name: `P1772 Org ${RUN}` });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  const pub = await createTestPoint(a.user.id, { statement: `Live public point ${RUN}`, tags: ['clarity'] });
  publicPointId = pub.id;
  cleanup.push(() => deleteTestPoint(pub.id));
  const priv = await createTestPoint(a.user.id, { statement: `Live private point ${RUN}`, visibility: 'private' });
  privatePointId = priv.id;
  cleanup.push(() => deleteTestPoint(priv.id));

  ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  pageA = await ctxA.newPage();
  await setTestSession(pageA, a.email);
  await pageA.goto('/chats');
  await pageA.getByLabel('Search chats and people').fill(b.name ?? `Boblive ${RUN}`);
  await pageA.getByRole('button', { name: new RegExp(`Message Boblive ${RUN}`) }).click();
  await expect(pageA).toHaveURL(/\/chats\/c\//);
  dmId = pageA.url().split('/chats/c/')[1].split(/[/?#]/)[0];
  // B shares the public point into the 1:1.
  const ins = await supabaseAdmin.from('chat_messages').insert({ conversation_id: dmId, author_id: b.user.id, body: '', attachment_kind: 'point', attachment_id: publicPointId });
  if (ins.error) throw new Error(`share insert: ${ins.error.message}`);
});

test.afterAll(async () => {
  await ctxA?.close();
  try {
    for (const undo of cleanup.reverse()) await undo().catch(() => undefined);
    await purgeChatFor([a?.user.id, b?.user.id].filter(Boolean) as string[], dmId ? [dmId] : []);
    if (org) await deleteTestOrganization(org.id);
  } finally {
    for (const u of [a, b, c]) if (u) await deleteTestUser(u.user.id);
  }
});

test('smoke: the 1:1 opens with the shared card and no console errors', async () => {
  const errors: string[] = [];
  pageA.on('pageerror', (e) => errors.push(e.message));
  await pageA.goto(`/chats/c/${dmId}`);
  await expect(pageA.getByTestId('attachment-point')).toBeVisible();
  expect(errors).toEqual([]);
});

test('1. the sharer\'s position is on the card and follows set, change and remove live', async () => {
  const card = pageA.getByTestId('attachment-point');
  const row = card.getByTestId('point-owner-row');
  // No position yet: the sender is still named.
  await expect(row).toContainText('Boblive');
  await expect(card.getByTestId('point-owner-no-position')).toBeVisible();
  const reloads: string[] = [];
  pageA.on('framenavigated', (f) => { if (f === pageA.mainFrame()) reloads.push(f.url()); });

  await createTestPosition(publicPointId, b.user.id, 'agree');
  await expect(row).toContainText('Agrees', { timeout: LIVE_MS });
  await createTestPosition(publicPointId, b.user.id, 'disagree');
  await expect(row).toContainText('Disagrees', { timeout: LIVE_MS });
  await createTestPosition(publicPointId, b.user.id, null);
  await expect(card.getByTestId('point-owner-no-position')).toBeVisible({ timeout: LIVE_MS });
  expect(reloads, 'no reload').toEqual([]);
});

test('2. an outsider gets no private position change, only an opaque id for its removal; the public control arrives', async () => {
  const outsider = await signIn(c);
  const got: Array<{ type: string; pointId?: string; oldId?: string; newKeys: string[]; oldKeys: string[] }> = [];
  const channel = outsider.client
    .channel(`p1772-outsider:${RUN}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'point_positions' }, (p) => {
      const n = (p.new ?? {}) as Record<string, unknown>;
      const o = (p.old ?? {}) as Record<string, unknown>;
      got.push({ type: p.eventType, pointId: n.point_id as string | undefined, oldId: o.id as string | undefined, newKeys: Object.keys(n), oldKeys: Object.keys(o) });
    });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('outsider channel never subscribed')), 20_000);
    channel.subscribe((s) => { if (s === 'SUBSCRIBED') { clearTimeout(t); resolve(); } });
  });
  try {
    // Control: the public point's change reaches the outsider (so a silence below is a filter, not a dead channel).
    let flip = false;
    const sawPublic = await fireUntil(
      () => {
        flip = !flip;
        return createTestPosition(publicPointId, a.user.id, flip ? 'agree' : 'disagree');
      },
      () => got.some((g) => g.type !== 'DELETE' && g.pointId === publicPointId),
    );
    expect(sawPublic, 'control: the outsider receives the public point').toBe(true);

    await createTestPosition(privatePointId, a.user.id, 'agree');
    await createTestPosition(privatePointId, a.user.id, 'disagree');
    const privateRow = await supabaseAdmin.from('point_positions').select('id').eq('point_id', privatePointId).eq('user_id', a.user.id).single();
    const privateRowId = privateRow.data?.id as string;
    expect(privateRowId).toBeTruthy();
    await createTestPosition(privatePointId, a.user.id, null);
    // The removal is the last write: once its event has arrived, the insert and update before it would have too.
    await expect.poll(() => got.some((g) => g.type === 'DELETE' && g.oldId === privateRowId), { timeout: 20_000 }).toBe(true);
    expect(got.filter((g) => g.type !== 'DELETE' && g.pointId === privatePointId), 'no private insert/update').toEqual([]);
    const removal = got.find((g) => g.type === 'DELETE' && g.oldId === privateRowId);
    expect(removal?.oldKeys, 'a removal carries only the row id').toEqual(['id']);
  } finally {
    await outsider.client.removeChannel(channel);
  }
});
