// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/chat-media/
//
// P1813. Every gate of handleChatMedia, exercised with fakes. Each refusal sits next to the same call
// succeeding for the entitled caller (the control), so a handler that refuses everything cannot pass.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  ERR, handleChatMedia, MAX_PHOTO_BYTES, MAX_THUMB_BYTES, UPLOAD_TTL_SECONDS, VIEW_TTL_SECONDS,
  type HandlerDeps, type PendingRow, type ReserveItem,
} from './handler.ts';

const ALICE = '11111111-1111-4111-8111-111111111111';
const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const U1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const U2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02';
const CLIENT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MSG = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SECRET = 'cron-secret-value';
const BUCKET = 'claritypledge-chat-media';

// ── fixtures ────────────────────────────────────────────────────────────────
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (m: number, p: number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const jpeg = (w: number, h: number, withExif = true) =>
  Uint8Array.from([
    0xff, 0xd8,
    ...seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...(withExif ? seg(0xe1, [...ascii('Exif'), 0, 0, ...ascii('GPS 52.52N')]) : []),
    ...seg(0xdb, [0, ...new Array(64).fill(1)]),
    ...seg(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]),
    0x12, 0x34, 0xff, 0xd9,
  ]);
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

const pk = (id: string, thumb = false) => `pending/${CONV}/${ALICE}/${id}${thumb ? '_t' : ''}.jpg`;
const mk = (id: string, thumb = false) => `m/${id}${thumb ? '_t' : ''}.jpg`;

// ── harness ─────────────────────────────────────────────────────────────────
interface World {
  calls: string[];
  store: Map<string, Uint8Array>;
  written: Map<string, Uint8Array>;
  commits: { items: unknown; body: string | null }[];
  deleted: string[];
  reserved: ReserveItem[][];
}

function setup(over: Partial<HandlerDeps> = {}, pendingRows?: PendingRow[]) {
  const w: World = { calls: [], store: new Map(), written: new Map(), commits: [], deleted: [], reserved: [] };
  const rows = pendingRows ?? [
    { upload_id: U1, committed: false, bytes: 5000, thumb_bytes: 3000 },
    { upload_id: U2, committed: false, bytes: 5000, thumb_bytes: 3000 },
  ];
  for (const id of [U1, U2]) {
    w.store.set(pk(id), jpeg(30, 20));
    w.store.set(pk(id, true), jpeg(3, 2));
  }
  const deps: HandlerDeps = {
    corsHeaders: { 'Access-Control-Allow-Origin': '*' },
    envReady: true,
    cronSecret: SECRET,
    getUserId: (t) => Promise.resolve(t === 'alice' ? ALICE : null),
    reserveUploads: (_u, _c, items) => {
      w.calls.push('reserve');
      w.reserved.push(items);
      const base = w.calls.length * 100;
      return Promise.resolve({
        kind: 'ok',
        uploadIds: items.map((_, i) => `dddddddd-dddd-4ddd-8ddd-dddddddd${String(base + i).padStart(4, '0')}`),
      });
    },
    signPut: (key, n) => {
      w.calls.push('sign');
      return Promise.resolve({ uploadUrl: `https://storage.googleapis.com/${BUCKET}/${key}?sig`, headers: { 'x-goog-content-length-range': `1,${n}` } });
    },
    pending: () => {
      w.calls.push('pending');
      return Promise.resolve({ kind: 'ok', rows });
    },
    readObject: (key, max) => {
      w.calls.push(`read:${key}`);
      const b = w.store.get(key);
      if (!b) return Promise.resolve({ kind: 'missing' });
      return Promise.resolve(b.length > max ? { kind: 'tooLarge' } : { kind: 'ok', bytes: b });
    },
    writeObject: (key, bytes) => {
      w.calls.push(`write:${key}`);
      w.written.set(key, bytes);
      return Promise.resolve();
    },
    deleteObject: (key) => {
      w.calls.push(`delete:${key}`);
      w.deleted.push(key);
      return Promise.resolve();
    },
    commitMedia: (input) => {
      w.calls.push('commit');
      w.commits.push({ items: input.items, body: input.body });
      return Promise.resolve({ kind: 'ok', message: { id: MSG, media: [] } });
    },
    viewTargets: () => {
      w.calls.push('view');
      return Promise.resolve({ kind: 'ok', rows: [] });
    },
    signGet: (key) => Promise.resolve(`https://storage.googleapis.com/${BUCKET}/${key}?sig`),
    sweepStale: () => Promise.resolve(0),
    purgeDue: () => Promise.resolve([]),
    purgeDone: () => Promise.resolve(),
    purgeFailed: () => Promise.resolve(),
    ...over,
  };
  return { w, deps };
}

const call = (deps: HandlerDeps, body: unknown, headers: Record<string, string> = { Authorization: 'Bearer alice' }) =>
  handleChatMedia(
    new Request('https://x.test/chat-media', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    deps,
  );
const uploadBody = (items = [{ bytes: 5000, thumbBytes: 3000 }]) => ({ mode: 'upload', conversationId: CONV, items });
const commitBody = (over: Record<string, unknown> = {}) => ({ mode: 'commit', conversationId: CONV, uploadIds: [U1, U2], clientId: CLIENT, ...over });
const errOf = async (r: Response) => (await r.json()).error;

// ── front gates ─────────────────────────────────────────────────────────────
Deno.test('OPTIONS answers CORS before anything else; env not ready is 500', async () => {
  const { deps } = setup({ envReady: false });
  const r = await handleChatMedia(new Request('https://x.test', { method: 'OPTIONS' }), deps);
  assertEquals(r.status, 200);
  assertEquals((await call(deps, uploadBody())).status, 500);
});

Deno.test('a body that is not a JSON object is 400; no/invalid bearer is 401; unknown mode is 400', async () => {
  const { deps } = setup();
  assertEquals((await call(deps, [1])).status, 400);
  assertEquals((await handleChatMedia(new Request('https://x.test', { method: 'POST', body: 'nope' }), deps)).status, 400);
  assertEquals((await call(deps, uploadBody(), {})).status, 401);
  assertEquals((await call(deps, uploadBody(), { Authorization: 'Bearer eve' })).status, 401);
  assertEquals((await call(deps, { mode: 'zzz' })).status, 400);
});

// ── sweep ───────────────────────────────────────────────────────────────────
Deno.test('sweep: wrong or missing secret 401 and never runs; right secret runs it; a JWT is not enough', async () => {
  let ran = 0;
  const { deps } = setup({ sweepStale: () => { ran++; return Promise.resolve(0); } });
  assertEquals((await call(deps, { mode: 'sweep' }, { 'x-cron-secret': 'wrong' })).status, 401);
  assertEquals((await call(deps, { mode: 'sweep' }, {})).status, 401);
  assertEquals((await call(deps, { mode: 'sweep' }, { Authorization: 'Bearer alice' })).status, 401);
  assertEquals(ran, 0);
  const ok = await call(deps, { mode: 'sweep' }, { 'x-cron-secret': SECRET });
  assertEquals(ok.status, 200);
  assertEquals(await ok.json(), { ok: true, staleQueued: 0, purged: 0, purgeFailed: 0 });
  assertEquals(ran, 1);
});

Deno.test('sweep: disabled when no secret is configured', async () => {
  const { deps } = setup({ cronSecret: '' });
  assertEquals((await call(deps, { mode: 'sweep' }, { 'x-cron-secret': '' })).status, 401);
});

Deno.test('sweep: queues stale uploads in the database, then drains the purge queue', async () => {
  const done: string[][] = [];
  const failed: string[] = [];
  const { w, deps } = setup({
    sweepStale: () => Promise.resolve(3),
    purgeDue: () => Promise.resolve(['m/gone1.jpg', 'm/bad.jpg']),
    deleteObject: (key) => {
      w.deleted.push(key);
      return key === 'm/bad.jpg' ? Promise.reject(new Error('boom')) : Promise.resolve();
    },
    purgeDone: (p) => { done.push(p); return Promise.resolve(); },
    purgeFailed: (p) => { failed.push(p); return Promise.resolve(); },
  });
  const r = await call(deps, { mode: 'sweep' }, { 'x-cron-secret': SECRET });
  assertEquals(await r.json(), { ok: true, staleQueued: 3, purged: 1, purgeFailed: 1 });
  assertEquals(done, [['m/gone1.jpg']]);
  assertEquals(failed, ['m/bad.jpg']);
  assertEquals(w.deleted, ['m/gone1.jpg', 'm/bad.jpg']);
});

Deno.test('commit: an expired upload (P0002) is 410 before any storage read, at pending and at post time', async () => {
  const { w, deps } = setup({ pending: () => Promise.resolve({ kind: 'expired' }) });
  const r = await call(deps, commitBody());
  assertEquals(r.status, 410);
  assertEquals(await errOf(r), ERR.uploadExpired);
  assertEquals(w.calls.filter((c) => c.startsWith('read:')), []);
  const { w: w2, deps: d2 } = setup({ commitMedia: () => Promise.resolve({ kind: 'expired' }) });
  assertEquals((await call(d2, commitBody())).status, 410);
  assertEquals(w2.deleted, []);
});

// ── upload ──────────────────────────────────────────────────────────────────
Deno.test('upload happy path: one all-or-none reservation for the set, two signed PUTs each, path-style URLs', async () => {
  const { w, deps } = setup();
  const r = await call(deps, uploadBody([{ bytes: 5000, thumbBytes: 3000 }, { bytes: 6000, thumbBytes: 2000 }]));
  assertEquals(r.status, 200);
  const j = await r.json();
  assertEquals(j.expiresInSeconds, UPLOAD_TTL_SECONDS);
  assertEquals(j.items.length, 2);
  assert(j.items[0].photo.uploadUrl.startsWith(`https://storage.googleapis.com/${BUCKET}/pending/${CONV}/${ALICE}/${j.items[0].uploadId}.jpg`));
  assert(j.items[0].thumb.uploadUrl.includes(`${j.items[0].uploadId}_t.jpg`));
  assertEquals(j.items[1].photo.uploadHeaders['x-goog-content-length-range'], '1,6000');
  assertEquals(w.calls.filter((c) => c === 'reserve').length, 1);
  assertEquals(w.reserved, [[{ bytes: 5000, thumbBytes: 3000 }, { bytes: 6000, thumbBytes: 2000 }]]);
  assertEquals(w.calls.filter((c) => c === 'sign').length, 4);
  assertEquals(new Set(j.items.map((i: { uploadId: string }) => i.uploadId)).size, 2);
});

Deno.test('upload: a database that returns the wrong number of ids is an error, nothing signed', async () => {
  let signed = 0;
  const { deps } = setup({
    reserveUploads: () => Promise.resolve({ kind: 'ok', uploadIds: ['dddddddd-dddd-4ddd-8ddd-dddddddd0001'] }),
    signPut: () => { signed++; return Promise.reject(new Error('must not sign')); },
  });
  const r = await call(deps, uploadBody([{ bytes: 5000, thumbBytes: 3000 }, { bytes: 6000, thumbBytes: 2000 }]));
  assertEquals(r.status, 500);
  assertEquals(signed, 0);
});

Deno.test('upload refused by the database signs nothing: 42501 -> 403, 22023 -> 422, 54000 -> 429', async () => {
  const cases: [string, number, string][] = [
    ['forbidden', 403, ERR.notMember], ['unsupported', 422, ERR.unsupported], ['rate', 429, ERR.dailyLimit],
  ];
  for (const [kind, status, error] of cases) {
    let signed = 0;
    const { deps } = setup({
      reserveUploads: () => Promise.resolve({ kind } as never),
      signPut: () => { signed++; return Promise.reject(new Error('must not sign')); },
    });
    const r = await call(deps, uploadBody());
    assertEquals(r.status, status);
    assertEquals(await errOf(r), error);
    assertEquals(signed, 0, kind);
  }
  assertEquals(ERR.dailyLimit, "You've shared a lot of photos today. Try again tomorrow.");
});

Deno.test('upload: shape errors 400, per-item size caps 413, nothing reserved', async () => {
  const { w, deps } = setup();
  assertEquals((await call(deps, { mode: 'upload', conversationId: 'nope', items: [{ bytes: 1, thumbBytes: 1 }] })).status, 400);
  assertEquals((await call(deps, { mode: 'upload', conversationId: CONV, items: [] })).status, 400);
  assertEquals((await call(deps, { mode: 'upload', conversationId: CONV })).status, 400);
  assertEquals((await call(deps, uploadBody([{ bytes: 0, thumbBytes: 10 }]))).status, 400);
  assertEquals((await call(deps, uploadBody([{ bytes: 1.5, thumbBytes: 10 }]))).status, 400);
  const many = await call(deps, uploadBody(Array.from({ length: 11 }, () => ({ bytes: 10, thumbBytes: 10 }))));
  assertEquals(many.status, 400);
  assertEquals(await errOf(many), 'You can send up to 10 photos at a time.');
  assertEquals((await call(deps, uploadBody([{ bytes: MAX_PHOTO_BYTES + 1, thumbBytes: 10 }]))).status, 413);
  assertEquals((await call(deps, uploadBody([{ bytes: 10, thumbBytes: MAX_THUMB_BYTES + 1 }]))).status, 413);
  assertEquals(w.calls.length, 0);
  // control: exactly at the caps is fine
  assertEquals((await call(deps, uploadBody([{ bytes: MAX_PHOTO_BYTES, thumbBytes: MAX_THUMB_BYTES }]))).status, 200);
  assertEquals((await call(deps, uploadBody(Array.from({ length: 10 }, () => ({ bytes: 10, thumbBytes: 10 }))))).status, 200);
});

// ── commit ──────────────────────────────────────────────────────────────────
Deno.test('commit: more than 10 ids, duplicate ids, bad ids, caption over 4000 are 400 before the database', async () => {
  const { w, deps } = setup();
  const eleven = Array.from({ length: 11 }, (_, i) => `dddddddd-dddd-4ddd-8ddd-dddddddddd${String(i).padStart(2, '0')}`);
  assertEquals((await call(deps, commitBody({ uploadIds: eleven }))).status, 400);
  assertEquals((await call(deps, commitBody({ uploadIds: [U1, U1] }))).status, 400);
  assertEquals((await call(deps, commitBody({ uploadIds: [] }))).status, 400);
  assertEquals((await call(deps, commitBody({ uploadIds: ['x'] }))).status, 400);
  assertEquals((await call(deps, commitBody({ clientId: 'x' }))).status, 400);
  assertEquals((await call(deps, commitBody({ body: 'a'.repeat(4001) }))).status, 400);
  assertEquals(w.calls.length, 0);
});

Deno.test('commit: a foreign or missing upload id is 403 BEFORE any storage read', async () => {
  const { w, deps } = setup({}, [{ upload_id: U1, committed: false, bytes: 5000, thumb_bytes: 3000 }]); // U2 not returned
  const r = await call(deps, commitBody());
  assertEquals(r.status, 403);
  assertEquals(w.calls.filter((c) => c.startsWith('read:') || c.startsWith('write:') || c.startsWith('delete:')), []);
  // the database itself refusing (42501) is the same
  const { w: w2, deps: d2 } = setup({ pending: () => Promise.resolve({ kind: 'forbidden' }) });
  assertEquals((await call(d2, commitBody())).status, 403);
  assertEquals(w2.calls.filter((c) => c.startsWith('read:')), []);
});

Deno.test('commit: stored object that is not a JPEG is 400, no message is posted, and nothing of it is written', async () => {
  const { w, deps } = setup();
  w.store.set(pk(U2), new TextEncoder().encode('GIF89a not a jpeg at all'));
  const r = await call(deps, commitBody());
  assertEquals(r.status, 400);
  assertEquals(await errOf(r), ERR.badImage);
  // items are processed one at a time: the earlier good item's copies may exist (the sweep removes them, its
  // ledger row is never committed); the bad item never reaches permanent storage, and no message is posted.
  for (const key of w.written.keys()) assert(!key.includes(U2), key);
  assertEquals(w.commits.length, 0);
});

Deno.test('commit: stored object larger than declared is 413; a missing object is 404', async () => {
  const { w, deps } = setup({}, [
    { upload_id: U1, committed: false, bytes: 10, thumb_bytes: 3000 }, // declared 10 bytes, stored is bigger
    { upload_id: U2, committed: false, bytes: 5000, thumb_bytes: 3000 },
  ]);
  assertEquals((await call(deps, commitBody())).status, 413);
  assertEquals(w.written.size, 0);
  const { w: w2, deps: d2 } = setup();
  w2.store.delete(pk(U1, true));
  assertEquals((await call(d2, commitBody())).status, 404);
});

Deno.test('commit happy path: clean copies written, EXIF/GPS gone, items in order with dimensions, pending deleted after', async () => {
  const { w, deps } = setup();
  const r = await call(deps, commitBody({ body: 'hello' }));
  assertEquals(r.status, 200);
  assertEquals((await r.json()).message.id, MSG);
  for (const id of [U1, U2]) {
    for (const thumb of [false, true]) {
      const out = w.written.get(mk(id, thumb));
      assert(out, mk(id, thumb));
      const t = text(out);
      assert(!t.includes('Exif') && !t.includes('GPS'));
      assertEquals([out[0], out[1], out.at(-2), out.at(-1)], [0xff, 0xd8, 0xff, 0xd9]);
    }
  }
  assertEquals(w.commits.length, 1);
  assertEquals(w.commits[0].body, 'hello');
  const items = w.commits[0].items as { id: string; width: number; height: number; bytes: number; thumb_bytes: number }[];
  assertEquals(items.map((i) => i.id), [U1, U2]);
  assertEquals([items[0].width, items[0].height], [30, 20]);
  assertEquals(items[0].bytes, w.written.get(mk(U1))!.length);
  assertEquals(items[0].thumb_bytes, w.written.get(mk(U1, true))!.length);
  // order: every write precedes the commit, every pending delete follows it
  const commitAt = w.calls.indexOf('commit');
  assert(w.calls.map((c, i) => (c.startsWith('write:') ? i : -1)).filter((i) => i >= 0).every((i) => i < commitAt));
  assertEquals(w.deleted.sort(), [pk(U1), pk(U1, true), pk(U2), pk(U2, true)].sort());
  assert(w.calls.map((c, i) => (c.startsWith('delete:') ? i : -1)).filter((i) => i >= 0).every((i) => i > commitAt));
});

Deno.test('commit: a failing pending delete does not fail the request', async () => {
  const { deps } = setup({ deleteObject: () => Promise.reject(new Error('gcs down')) });
  assertEquals((await call(deps, commitBody())).status, 200);
});

Deno.test('commit: database refusals at post time map to 403/422/429 and delete nothing', async () => {
  const cases: [string, number][] = [['forbidden', 403], ['unsupported', 422], ['rate', 429]];
  for (const [kind, status] of cases) {
    const { w, deps } = setup({ commitMedia: () => Promise.resolve({ kind } as never) });
    assertEquals((await call(deps, commitBody())).status, status);
    assertEquals(w.deleted, []);
  }
});

Deno.test('commit replay: all rows already committed returns the first row without reading storage', async () => {
  const { w, deps } = setup({}, [
    { upload_id: U1, committed: true, bytes: 5000, thumb_bytes: 3000 },
    { upload_id: U2, committed: true, bytes: 5000, thumb_bytes: 3000 },
  ]);
  const r = await call(deps, commitBody());
  assertEquals(r.status, 200);
  assertEquals((await r.json()).message.id, MSG);
  assertEquals(w.calls.filter((c) => c.startsWith('read:') || c.startsWith('write:') || c.startsWith('delete:')), []);
  assertEquals(w.commits.length, 1);
});

Deno.test('commit: pending copies gone because a concurrent request for the same send finished first is answered as its replay', async () => {
  // First look: not yet committed. Second look (after the read found nothing): the other request committed them.
  let looks = 0;
  const { w, deps } = setup({
    pending: () => {
      looks++;
      const committed = looks > 1;
      return Promise.resolve({ kind: 'ok', rows: [U1, U2].map((id) => ({ upload_id: id, committed, bytes: 5000, thumb_bytes: 3000 })) });
    },
  });
  for (const id of [U1, U2]) for (const t of [false, true]) w.store.delete(pk(id, t));
  const r = await call(deps, commitBody());
  assertEquals(r.status, 200);
  assertEquals((await r.json()).message.id, MSG);
  assertEquals(looks, 2);
  assertEquals(w.written.size, 0);
  assertEquals(w.deleted, []);
  // control: still uncommitted on the second look keeps the 404 (the 'missing object is 404' test covers the default)
});

// ── view ────────────────────────────────────────────────────────────────────
Deno.test('view: 403 for a non-member, empty set is 200 [], happy path signs path-style URLs in position order', async () => {
  const { deps: denied } = setup({ viewTargets: () => Promise.resolve({ kind: 'forbidden' }) });
  assertEquals((await call(denied, { mode: 'view', messageId: MSG })).status, 403);

  const { deps: empty } = setup();
  const e = await call(empty, { mode: 'view', messageId: MSG });
  assertEquals(e.status, 200);
  assertEquals((await e.json()).items, []);

  const { deps } = setup({
    viewTargets: () => Promise.resolve({
      kind: 'ok',
      rows: [
        { media_id: U2, path: mk(U2), thumb_path: mk(U2, true), position: 1 },
        { media_id: U1, path: mk(U1), thumb_path: mk(U1, true), position: 0 },
      ],
    }),
  });
  const r = await call(deps, { mode: 'view', messageId: MSG });
  assertEquals(r.status, 200);
  const j = await r.json();
  assertEquals(j.expiresInSeconds, VIEW_TTL_SECONDS);
  assertEquals(j.items.map((i: { id: string }) => i.id), [U1, U2]);
  assertEquals(j.items[0].url, `https://storage.googleapis.com/${BUCKET}/${mk(U1)}?sig`);
  assertEquals(j.items[0].thumbUrl, `https://storage.googleapis.com/${BUCKET}/${mk(U1, true)}?sig`);

  assertEquals((await call(deps, { mode: 'view', messageId: 'bad' })).status, 400);
});
