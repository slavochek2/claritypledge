/**
 * @file p1813-chat-photos.spec.ts
 *
 * P1813 photos in chat, against the REAL `chat-media` edge function and the REAL private TEST bucket (no stubs).
 * Two people in a 1:1 plus an outsider, all signed in through the anon key exactly like the app.
 *
 *   1. A sends one photo whose bytes carry GPS EXIF and a camera make (e2e/fixtures/p1813/gps-photo.jpg), uploaded
 *      straight to the signed URL as a modified client would; B can view it and the stored copy carries no
 *      Exif, no GPS, no camera make (AC: location metadata).
 *   2. The outsider is refused a view URL (403); B, after A blocks B, is refused too (AC: who may view).
 *   3. A file that is not a JPEG is refused at commit (400); a PUT above the declared size is refused by storage;
 *      11 items are refused (400) (AC: limits).
 *   4. B forwards it; A deletes the original; the forward still shows and loads both sizes (AC: forward survives).
 *   5. The chat list previews a captionless photo as "Photo".
 *   6. The 200 MB daily limit answers 429 with its message, and a refused set reserves nothing (AC: daily limit).
 *   7. Erasing a person queues their stored photos for deletion even where forwarded; the forward keeps its entry
 *      and is given no URL for it, which the grid shows as "Removed" (AC: erasure).
 *   8. A reader blocked by, or blocking, the uploader gets no URL for the uploader's item inside a third person's
 *      forward, while other readers still do (AC: who may view; review round 1).
 *   9. A forward of a report-removed message, one or two hops away, gets no URL for its items (review round 1).
 *
 * Run: npx playwright test --project=integration e2e/integration/p1813-chat-photos.spec.ts
 * Needs: chat-media deployed on the active TEST server with its bucket secrets (P1813 pre-deploy checklist).
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestUser, deleteTestUser, type TestUser } from '../helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from '../helpers/test-organization';
import { adminMessages, ok, purgeChatFor, RUN, signIn, type SignedIn } from '../helpers/test-chat';
import { supabaseAdmin } from '../helpers/supabase-admin';

const FIX = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'p1813');
const GPS_PHOTO = new Uint8Array(readFileSync(join(FIX, 'gps-photo.jpg')));
const latin1 = (b: Uint8Array) => Buffer.from(b).toString('latin1');

let org: TestOrganization;
let a: TestUser, b: TestUser, s: TestUser;
let sA: SignedIn, sB: SignedIn, sS: SignedIn;
let dm = '';

type Invoke = { status: number; body: Record<string, unknown> };
async function media(who: SignedIn, body: Record<string, unknown>): Promise<Invoke> {
  const { data, error } = await who.client.functions.invoke('chat-media', { body });
  if (!error) return { status: 200, body: data as Record<string, unknown> };
  const ctx = (error as { context?: Response }).context;
  const status = ctx?.status ?? 0;
  let parsed: Record<string, unknown> = {};
  try { parsed = (await ctx?.json()) ?? {}; } catch { /* not json */ }
  return { status, body: parsed };
}

type Slot = { uploadUrl: string; uploadHeaders: Record<string, string> };
type UploadItem = { uploadId: string; photo: Slot; thumb: Slot };
async function put(slot: Slot, bytes: Uint8Array): Promise<number> {
  const res = await fetch(slot.uploadUrl, { method: 'PUT', headers: slot.uploadHeaders, body: Buffer.from(bytes) });
  return res.status;
}

/** Upload mode + both PUTs for each photo; returns the upload ids. */
async function uploadPhotos(who: SignedIn, photos: Uint8Array[]): Promise<string[]> {
  const up = await media(who, { mode: 'upload', conversationId: dm, items: photos.map((p) => ({ bytes: p.length, thumbBytes: p.length })) });
  expect(up.status, JSON.stringify(up.body)).toBe(200);
  const items = up.body.items as UploadItem[];
  for (let i = 0; i < items.length; i++) {
    expect(await put(items[i].photo, photos[i])).toBe(200);
    expect(await put(items[i].thumb, photos[i])).toBe(200);
  }
  return items.map((it) => it.uploadId);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  org = await createTestOrganization({ name: `P1813 Photos Org ${RUN}` });
  a = await createTestUser({ name: `Phototest A ${RUN}` });
  b = await createTestUser({ name: `Phototest B ${RUN}` });
  s = await createTestUser({ name: `Phototest S ${RUN}` });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  sA = await signIn(a);
  sB = await signIn(b);
  sS = await signIn(s);
  dm = await ok<string>(sA.client.rpc('start_dm', { p_other: b.user.id }), 'A starts a 1:1 with B');
});

test.afterAll(async () => {
  await purgeChatFor([a?.user.id, b?.user.id, s?.user.id].filter(Boolean) as string[], dm ? [dm] : []);
  for (const u of [a, b, s]) if (u) await deleteTestUser(u.user.id);
  if (org) await deleteTestOrganization(org.id);
});

let messageId = '';

test('a photo with GPS EXIF is stored without it, and a member can view it', async () => {
  expect(latin1(GPS_PHOTO)).toContain('Exif'); // control: the fixture really carries the metadata
  expect(latin1(GPS_PHOTO)).toContain('TestPhone');

  const ids = await uploadPhotos(sA, [GPS_PHOTO]);
  const commit = await media(sA, { mode: 'commit', conversationId: dm, uploadIds: ids, body: 'Summit!', clientId: randomUUID() });
  expect(commit.status, JSON.stringify(commit.body)).toBe(200);
  const msg = commit.body.message as { id: string; body: string; media: { id: string; w: number; h: number }[] };
  expect(msg.body).toBe('Summit!');
  expect(msg.media).toEqual([{ id: ids[0], w: 1200, h: 900 }]);
  messageId = msg.id;

  const view = await media(sB, { mode: 'view', messageId });
  expect(view.status).toBe(200);
  const items = view.body.items as { id: string; thumbUrl: string; url: string }[];
  expect(items).toHaveLength(1);
  expect(items[0].url).toMatch(/^https:\/\/storage\.googleapis\.com\//); // path-style: the host prod CSP allows
  // Signed for 120 seconds from now: GCS refuses the URL after X-Goog-Date + X-Goog-Expires.
  for (const url of [items[0].url, items[0].thumbUrl]) {
    const q = new URL(url).searchParams;
    expect(q.get('X-Goog-Expires')).toBe('120');
    const signed = Date.parse((q.get('X-Goog-Date') ?? '').replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'));
    expect(Math.abs(Date.now() - signed), 'signed just now').toBeLessThan(60_000);
  }
  for (const url of [items[0].url, items[0].thumbUrl]) {
    const res = await fetch(url);
    expect(res.status).toBe(200);
    const stored = new Uint8Array(await res.arrayBuffer());
    expect([stored[0], stored[1]]).toEqual([0xff, 0xd8]);
    const text = latin1(stored);
    for (const needle of ['Exif', 'GPS', 'TestPhone', 'JFIF']) expect(text, needle).not.toContain(needle);
  }
});

test('an outsider is refused a view URL', async () => {
  const view = await media(sS, { mode: 'view', messageId });
  expect(view.status).toBe(403);
});

test('limits: not a JPEG, over the declared size, more than 10 items', async () => {
  const gif = new TextEncoder().encode('GIF89a definitely not a jpeg ' + 'x'.repeat(200));
  const up = await media(sA, { mode: 'upload', conversationId: dm, items: [{ bytes: gif.length, thumbBytes: gif.length }] });
  expect(up.status).toBe(200);
  const [item] = up.body.items as UploadItem[];
  expect(await put(item.photo, gif)).toBe(200);
  expect(await put(item.thumb, gif)).toBe(200);
  const bad = await media(sA, { mode: 'commit', conversationId: dm, uploadIds: [item.uploadId], clientId: randomUUID() });
  expect(bad.status).toBe(400);

  const small = await media(sA, { mode: 'upload', conversationId: dm, items: [{ bytes: 100, thumbBytes: 100 }] });
  const [slot] = small.body.items as UploadItem[];
  expect(await put(slot.photo, GPS_PHOTO)).not.toBe(200); // storage enforces the signed size range

  const eleven = await media(sA, { mode: 'upload', conversationId: dm, items: Array.from({ length: 11 }, () => ({ bytes: 10, thumbBytes: 10 })) });
  expect(eleven.status).toBe(400);
});

test('the 200 MB daily limit refuses with 429, and a refused request reserves nothing', async () => {
  // Reservations count when the upload is requested, so no bytes need to move: 4 x 10 full-size items is ~180 MB.
  const full = () => Array.from({ length: 10 }, () => ({ bytes: 4 * 1024 * 1024, thumbBytes: 300 * 1024 }));
  for (let i = 0; i < 4; i++) {
    const up = await media(sA, { mode: 'upload', conversationId: dm, items: full() });
    expect(up.status, `batch ${i + 1}: ${JSON.stringify(up.body)}`).toBe(200);
  }
  const over = await media(sA, { mode: 'upload', conversationId: dm, items: full() });
  expect(over.status).toBe(429);
  expect(over.body.error).toBe("You've shared a lot of photos today. Try again tomorrow.");
  // All or none: had the refused set been partly reserved, ~225 MB would now be counted and this would be refused too.
  const small = await media(sA, { mode: 'upload', conversationId: dm, items: [{ bytes: 1000, thumbBytes: 100 }] });
  expect(small.status, JSON.stringify(small.body)).toBe(200);
});

test('erasing a person deletes their photos even where forwarded; the forward keeps its entry and gets no URL', async () => {
  const e = await createTestUser({ name: `Phototest E ${RUN}` });
  try {
    await createTestMembership(org.id, e.user.id);
    const sE = await signIn(e);
    const dmEB = await ok<string>(sE.client.rpc('start_dm', { p_other: b.user.id }), 'E starts a 1:1 with B');
    const up = await media(sE, { mode: 'upload', conversationId: dmEB, items: [{ bytes: GPS_PHOTO.length, thumbBytes: GPS_PHOTO.length }] });
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    const [item] = up.body.items as UploadItem[];
    expect(await put(item.photo, GPS_PHOTO)).toBe(200);
    expect(await put(item.thumb, GPS_PHOTO)).toBe(200);
    const sent = await media(sE, { mode: 'commit', conversationId: dmEB, uploadIds: [item.uploadId], clientId: randomUUID() });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const source = (sent.body.message as { id: string }).id;

    const fwd = await ok<{ id: string }>(
      sB.client.rpc('forward_chat_message', { p_source: source, p_target_conversation: dm, p_note: null, p_client_id: randomUUID() }),
      'B forwards E\'s photo into the chat with A');
    const before = await media(sA, { mode: 'view', messageId: fwd.id });
    expect(before.status).toBe(200);
    const [was] = before.body.items as { url: string }[];
    expect((await fetch(was.url)).status).toBe(200); // control: the object is there before erasure

    await ok(supabaseAdmin.rpc('erase_chat_data_for', { p_uid: e.user.id }), 'erase E');

    const after = await media(sA, { mode: 'view', messageId: fwd.id });
    expect(after.status).toBe(200);
    expect(after.body.items).toEqual([]); // the grid shows "Removed" for an entry with no URL
    const row = (await adminMessages(dm)).find((m) => m.id === fwd.id) as unknown as { media: unknown[] };
    expect(row.media).toHaveLength(1);
    const purge = await supabaseAdmin.rpc('chat_media_purge_due', { p_limit: 100 });
    expect(purge.error).toBeNull();
    expect(purge.data as string[]).toEqual(expect.arrayContaining([`m/${item.uploadId.toLowerCase()}.jpg`]));
  } finally {
    await purgeChatFor([e.user.id]);
    await deleteTestUser(e.user.id);
  }
});

test('a person who left the group is refused a new view URL for its photos', async () => {
  const og = await createTestOrganization({ name: `P1813 Photos Group ${RUN}` });
  const l = await createTestUser({ name: `Phototest L ${RUN}` });
  let group = '';
  try {
    const joined = new Date(Date.now() - 3_600_000).toISOString();
    await createTestMembership(og.id, a.user.id, { acceptedAt: joined });
    await createTestMembership(og.id, l.user.id, { acceptedAt: joined });
    const made = await supabaseAdmin.from('chat_conversations').insert({ kind: 'group', org_id: og.id }).select('id').single();
    expect(made.error).toBeNull();
    group = (made.data as { id: string }).id;
    const sL = await signIn(l);
    const src = await sendPhoto(sA, group);
    const before = await media(sL, { mode: 'view', messageId: src.id });
    expect(before.status, 'control: a member sees it').toBe(200);
    expect(before.body.items).toHaveLength(1);

    const left = await supabaseAdmin.from('membership').delete().eq('org_id', og.id).eq('user_id', l.user.id);
    expect(left.error).toBeNull();
    const after = await media(sL, { mode: 'view', messageId: src.id });
    expect(after.status).toBe(403);
  } finally {
    if (group) await supabaseAdmin.from('chat_conversations').delete().eq('id', group);
    await deleteTestUser(l.user.id);
    await supabaseAdmin.from('membership').delete().eq('org_id', og.id);
    await deleteTestOrganization(og.id);
  }
});

test('deleting a message removes a photo no other message holds, and queues its objects for deletion', async () => {
  const src = await sendPhoto(sA, dm);
  const id = src.uploadId.toLowerCase();
  const before = await supabaseAdmin.from('chat_media').select('id').eq('id', id);
  expect(before.data, 'control: stored').toHaveLength(1);

  await ok(sA.client.rpc('delete_chat_message', { p_message: src.id }), 'A deletes it');
  const after = await supabaseAdmin.from('chat_media').select('id').eq('id', id);
  expect(after.error).toBeNull();
  expect(after.data).toEqual([]);
  const purge = await supabaseAdmin.from('chat_media_purge').select('path').like('path', `%${id}%`);
  expect((purge.data ?? []).map((r) => (r as { path: string }).path)).toEqual(expect.arrayContaining([`m/${id}.jpg`, `m/${id}_t.jpg`]));
});

/** One photo from `who` into `conv`, uploaded and committed; returns the message id and the upload id. */
async function sendPhoto(who: SignedIn, conv: string): Promise<{ id: string; uploadId: string }> {
  const up = await media(who, { mode: 'upload', conversationId: conv, items: [{ bytes: GPS_PHOTO.length, thumbBytes: GPS_PHOTO.length }] });
  expect(up.status, JSON.stringify(up.body)).toBe(200);
  const [item] = up.body.items as UploadItem[];
  expect(await put(item.photo, GPS_PHOTO)).toBe(200);
  expect(await put(item.thumb, GPS_PHOTO)).toBe(200);
  const sent = await media(who, { mode: 'commit', conversationId: conv, uploadIds: [item.uploadId], clientId: randomUUID() });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  return { id: (sent.body.message as { id: string }).id, uploadId: item.uploadId };
}

const forward = (who: SignedIn, source: string, conv: string) =>
  ok<{ id: string }>(who.client.rpc('forward_chat_message', { p_source: source, p_target_conversation: conv, p_note: null, p_client_id: randomUUID() }), 'forward');

test('a reader blocked by (or blocking) the uploader gets no link to their photo inside someone else\'s forward', async () => {
  const f = await createTestUser({ name: `Phototest F ${RUN}` });
  try {
    await createTestMembership(org.id, f.user.id);
    const sF = await signIn(f);
    const dmFB = await ok<string>(sF.client.rpc('start_dm', { p_other: b.user.id }), 'F starts a 1:1 with B');
    const src = await sendPhoto(sF, dmFB);
    const fwd = await forward(sB, src.id, dm); // B forwards F's photo into the chat with A: F is not in it

    const before = await media(sA, { mode: 'view', messageId: fwd.id });
    expect(before.status).toBe(200);
    expect(before.body.items).toHaveLength(1); // control: A sees F's photo through B's forward

    await ok(sA.client.rpc('block_user', { p_other: f.user.id }), 'A blocks F');
    const blocked = await media(sA, { mode: 'view', messageId: fwd.id });
    expect(blocked.status).toBe(200); // the forward is B's, and A may read B's messages
    expect(blocked.body.items).toEqual([]); // but F's item is left out: the grid shows "Removed"
    const other = await media(sB, { mode: 'view', messageId: fwd.id });
    expect(other.body.items).toHaveLength(1); // per reader: B, who blocked nobody, still sees it
    await ok(sA.client.rpc('unblock_user', { p_other: f.user.id }), 'A unblocks F');

    await ok(sF.client.rpc('block_user', { p_other: a.user.id }), 'F blocks A'); // the other direction
    const blockedBy = await media(sA, { mode: 'view', messageId: fwd.id });
    expect(blockedBy.status).toBe(200);
    expect(blockedBy.body.items).toEqual([]);
  } finally {
    await purgeChatFor([f.user.id]);
    await deleteTestUser(f.user.id);
  }
});

test('a forward of a removed message gives no link to its photos, at any depth of forwarding (22 hops)', async () => {
  const g = await createTestUser({ name: `Phototest G ${RUN}` });
  try {
    await createTestMembership(org.id, g.user.id);
    const sG = await signIn(g);
    const dmGB = await ok<string>(sG.client.rpc('start_dm', { p_other: b.user.id }), 'G starts a 1:1 with B');
    const src = await sendPhoto(sG, dmGB);
    const fwd1 = await forward(sB, src.id, dm); // one hop
    const fwd2 = await forward(sA, fwd1.id, dm); // a forward of the forward: two hops from G's message
    // A long chain: removal walks it to the end (P1763), so the view check must too (it once stopped at 20 hops).
    let deep = fwd2;
    for (let hop = 3; hop <= 22; hop++) deep = await forward(hop % 2 ? sB : sA, deep.id, dm);
    for (const id of [fwd1.id, fwd2.id, deep.id]) {
      const v = await media(sA, { mode: 'view', messageId: id });
      expect(v.body.items, `control ${id}`).toHaveLength(1);
    }

    // The removal record a report decision writes (P1763). Written directly: deciding a report needs the one TEST
    // admin, a server-wide singleton this spec must not take. Only the record is under test here, not the text scrub.
    // owner_id = G, so deleting G in `finally` removes the record with the account.
    const removal = await supabaseAdmin.from('report_removals').insert({
      kind: 'chat_message', item_id: src.id, owner_id: g.user.id, original: { row: { body: null } },
    });
    expect(removal.error).toBeNull();

    for (const id of [fwd1.id, fwd2.id, deep.id]) {
      const v = await media(sA, { mode: 'view', messageId: id });
      expect(v.status).toBe(200);
      expect(v.body.items, `after removal ${id}`).toEqual([]);
    }
  } finally {
    await purgeChatFor([g.user.id]);
    await deleteTestUser(g.user.id);
    const left = await supabaseAdmin.from('report_removals').select('item_id').eq('owner_id', g.user.id);
    expect(left.data ?? []).toEqual([]);
  }
});

test('a forwarded copy keeps working after the original is deleted; a blocked person is refused', async () => {
  const fwd = await ok<{ id: string; media: unknown }>(
    sB.client.rpc('forward_chat_message', { p_source: messageId, p_target_conversation: dm, p_note: null, p_client_id: randomUUID() }),
    'B forwards the photo');
  expect(fwd.media).toEqual([{ id: expect.any(String), w: 1200, h: 900 }]);

  await ok(sA.client.rpc('delete_chat_message', { p_message: messageId }), 'A deletes the original');
  const gone = await media(sB, { mode: 'view', messageId });
  expect(gone.status).toBe(200);
  expect(gone.body.items).toEqual([]);

  const view = await media(sA, { mode: 'view', messageId: fwd.id });
  expect(view.status).toBe(200);
  const items = view.body.items as { url: string; thumbUrl: string }[];
  expect(items).toHaveLength(1);
  expect((await fetch(items[0].url)).status).toBe(200);

  // a captionless photo previews as "Photo" in the chat list
  const chats = await ok<{ conversation_id: string; last_body: string | null }[]>(sA.client.rpc('get_my_chats'), 'A lists chats');
  expect(chats.find((c) => c.conversation_id === dm)?.last_body).toBe('Photo');

  // B blocks A: A is refused a new URL for B's forward.
  await ok(sB.client.rpc('block_user', { p_other: a.user.id }), 'B blocks A');
  const blocked = await media(sA, { mode: 'view', messageId: fwd.id });
  expect(blocked.status).toBe(403);
});
