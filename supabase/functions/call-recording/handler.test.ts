// Deno test: cd <cp-root>/supabase/functions && deno test --config deno.json call-recording/handler.test.ts
//
// P1799. Exercises every gate of handleCallRecording with fakes. Every fake records its calls so
// tests can assert what was, and was NOT, called.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  type CallerDb,
  type DeviceToVerify,
  type ErasureDue,
  expectedObjects,
  handleCallRecording,
  type HandlerDeps,
  segmentObject,
  TICK_DELETE_PER_RECORDING,
} from './handler.ts';
import { attachmentHeader, downloadName, ObjectExistsError } from './model.ts';

const REC = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const RUN = '44444444-4444-4444-8444-444444444444';
const DEV = 'device-abc123';
const SECRET = 'cron-secret';
const NOW = new Date('2026-12-09T10:00:00.000Z');

interface Calls {
  getUserId: string[];
  callerDb: string[];
  uploadCheck: Array<[string, string]>;
  outputs: string[];
  startResumable: Array<{ object: string; type: string; origin: string; metadata: Record<string, string>; bytes: number }>;
  signDownload: Array<{ object: string; fileName: string; ttl: number }>;
  list: Array<{ prefix: string; max: number }>;
  remove: string[];
  devicesToVerify: Date[];
  deviceChecked: Array<{ device: DeviceToVerify; complete: boolean }>;
  expired: Date[];
  markPurged: string[];
  purge: string[];
  dueCombine: Date[];
  erasureDone: ErasureDue[];
  claim: Array<[string, Date]>;
  combineDone: Array<{ rec: string; run: string; ok: boolean; outputs: unknown; ff: number | null }>;
  startCombine: Array<Record<string, unknown>>;
  logs: string[];
}

interface Fakes {
  check: Awaited<ReturnType<CallerDb['uploadCheck']>>;
  outputs: Array<{ object?: string; kind?: string }> | null;
  listResult: string[];
  devices: DeviceToVerify[];
  expiredRows: Array<{ recording_id: string; purged_at: string | null }>;
  dueIds: string[];
  erasures: ErasureDue[];
  manifest: Record<string, unknown> | null;
  combineDoneResult: boolean;
  startError?: Error;
}

function makeDeps(
  overrides: Partial<HandlerDeps> = {},
  fakes: Partial<Fakes> = {},
): HandlerDeps & { calls: Calls; fakes: Fakes } {
  const f: Fakes = {
    check: { ok: true, container: 'webm' },
    outputs: [],
    listResult: [],
    devices: [],
    expiredRows: [],
    dueIds: [],
    erasures: [],
    manifest: null,
    combineDoneResult: true,
    ...fakes,
  };
  const calls: Calls = {
    getUserId: [], callerDb: [], uploadCheck: [], outputs: [], startResumable: [], signDownload: [], list: [], remove: [],
    devicesToVerify: [], deviceChecked: [], expired: [], markPurged: [], purge: [], dueCombine: [], erasureDone: [], claim: [],
    combineDone: [], startCombine: [], logs: [],
  };
  return {
    calls,
    fakes: f,
    corsHeaders: { 'Access-Control-Allow-Origin': 'http://localhost:5001' },
    origin: 'http://localhost:5001',
    envReady: true,
    getUserId: (token) => {
      calls.getUserId.push(token);
      return Promise.resolve(token === 'alice' ? USER : null);
    },
    callerDb: (token) => {
      calls.callerDb.push(token);
      return {
        uploadCheck: (rec, dev) => {
          calls.uploadCheck.push([rec, dev]);
          return Promise.resolve(f.check);
        },
        outputs: (rec) => {
          calls.outputs.push(rec);
          return Promise.resolve(f.outputs);
        },
      };
    },
    serviceDb: {
      devicesToVerify: (now) => {
        calls.devicesToVerify.push(now);
        return Promise.resolve(f.devices);
      },
      deviceChecked: (device, complete) => {
        calls.deviceChecked.push({ device, complete });
        return Promise.resolve();
      },
      expired: (now) => {
        calls.expired.push(now);
        return Promise.resolve(f.expiredRows);
      },
      markPurged: (rec) => {
        calls.markPurged.push(rec);
        return Promise.resolve();
      },
      purge: (rec) => {
        calls.purge.push(rec);
        return Promise.resolve();
      },
      erasuresDue: () => Promise.resolve(f.erasures),
      erasureDone: (e) => {
        calls.erasureDone.push(e);
        return Promise.resolve();
      },
      dueCombine: (now) => {
        calls.dueCombine.push(now);
        return Promise.resolve(f.dueIds);
      },
      claim: (rec, now) => {
        calls.claim.push([rec, now]);
        return Promise.resolve(f.manifest);
      },
      combineDone: (rec, run, ok, outputs, ff) => {
        calls.combineDone.push({ rec, run, ok, outputs, ff });
        return Promise.resolve(f.combineDoneResult);
      },
    },
    bucket: {
      startResumable: (object, type, origin, metadata, bytes) => {
        calls.startResumable.push({ object, type, origin, metadata, bytes });
        return f.startError ? Promise.reject(f.startError) : Promise.resolve('https://storage.example/session-xyz');
      },
      signDownload: (object, fileName, ttl) => {
        calls.signDownload.push({ object, fileName, ttl });
        return Promise.resolve('https://storage.example/signed-get');
      },
      list: (prefix, max) => {
        calls.list.push({ prefix, max });
        return Promise.resolve(f.listResult);
      },
      remove: (object) => {
        calls.remove.push(object);
        return Promise.resolve();
      },
    },
    startCombine: (manifest) => {
      calls.startCombine.push(manifest);
      return Promise.resolve();
    },
    cronSecretMatches: (given) => given === SECRET,
    allowAsOf: true,
    now: () => NOW,
    log: (msg) => {
      calls.logs.push(msg);
    },
    ...overrides,
  };
}

function req(body: unknown, opts: { bearer?: string | null; cron?: string | null; method?: string } = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.bearer) headers['Authorization'] = `Bearer ${opts.bearer}`;
  if (opts.cron) headers['x-cron-secret'] = opts.cron;
  const method = opts.method ?? 'POST';
  return new Request('https://example.com/functions/v1/call-recording', {
    method,
    headers,
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
}

async function call(deps: HandlerDeps, body: unknown, opts: Parameters<typeof req>[1] = {}) {
  const res = await handleCallRecording(req(body, opts), deps);
  const parsed = await res.json().catch(() => ({}));
  return { status: res.status, body: parsed as Record<string, unknown> };
}

// ── basics ──────────────────────────────────────────────────────────────────

Deno.test('OPTIONS returns 200 with cors headers', async () => {
  const deps = makeDeps();
  const res = await handleCallRecording(req(null, { method: 'OPTIONS' }), deps);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5001');
});

Deno.test('non-POST is 405', async () => {
  const res = await handleCallRecording(req(null, { method: 'GET' }), makeDeps());
  assertEquals(res.status, 405);
});

Deno.test('envReady false is 500', async () => {
  const r = await call(makeDeps({ envReady: false }), { mode: 'tick' }, { cron: SECRET });
  assertEquals(r.status, 500);
});

Deno.test('invalid JSON is 400', async () => {
  const r = await call(makeDeps(), '{not json');
  assertEquals(r.status, 400);
});

Deno.test('non-object JSON bodies are 400', async () => {
  assertEquals((await call(makeDeps(), 'null')).status, 400);
  assertEquals((await call(makeDeps(), '[1]')).status, 400);
});

Deno.test('unknown mode is 400', async () => {
  const r = await call(makeDeps(), { mode: 'nope' });
  assertEquals(r.status, 400);
});

// ── sign-upload ─────────────────────────────────────────────────────────────

const GOOD_UP = {
  mode: 'sign-upload', recording_id: REC, device_id: DEV, track: 'av', span: 3, seq: 12,
  content_type: 'video/webm;codecs=vp9,opus', bytes: 4_000_000,
};

Deno.test('sign-upload (review r2, GLM 2): a segment already in the bucket answers 409, any other storage failure 502', async () => {
  const exists = await call(makeDeps({}, { startError: new ObjectExistsError('x') }), GOOD_UP, { bearer: 'alice' });
  assertEquals(exists.status, 409);
  const down = await call(makeDeps({}, { startError: new Error('resumable start returned 503') }), GOOD_UP, { bearer: 'alice' });
  assertEquals(down.status, 502);
});

Deno.test('sign-upload (review r1, Opus 5): the session carries the segment size; a size missing, zero or over 32 MiB is 400', async () => {
  const ok = makeDeps();
  assertEquals((await call(ok, GOOD_UP, { bearer: 'alice' })).status, 200);
  assertEquals(ok.calls.startResumable[0].bytes, 4_000_000);
  for (const bytes of [undefined, 0, -1, 1.5, 32 * 1024 * 1024 + 1, '100']) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_UP, bytes }, { bearer: 'alice' });
    assertEquals(r.status, 400, `bytes ${bytes}`);
    assertEquals(deps.calls.startResumable.length, 0);
  }
});

Deno.test('sign-upload: missing Authorization is 401 and nothing is called', async () => {
  const deps = makeDeps();
  const r = await call(deps, GOOD_UP);
  assertEquals(r.status, 401);
  assertEquals(deps.calls.getUserId.length, 0);
  assertEquals(deps.calls.callerDb.length, 0);
});

Deno.test('sign-upload: invalid token is 401 and the db is not touched', async () => {
  const deps = makeDeps();
  const r = await call(deps, GOOD_UP, { bearer: 'stranger' });
  assertEquals(r.status, 401);
  assertEquals(deps.calls.getUserId, ['stranger']);
  assertEquals(deps.calls.callerDb.length, 0);
  assertEquals(deps.calls.uploadCheck.length, 0);
});

Deno.test('sign-upload: each bad field is 400 and the db check never runs', async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ['bad uuid', { recording_id: 'not-a-uuid' }],
    ['uppercase uuid', { recording_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA' }],
    ['device too short', { device_id: 'short' }],
    ['device with dot', { device_id: 'device.abc123' }],
    ['device too long', { device_id: 'a'.repeat(65) }],
    ['device with slash', { device_id: 'dev/../abc123' }],
    ['bad track', { track: 'video' }],
    ['span -1', { span: -1 }],
    ['span 10000', { span: 10000 }],
    ['seq 100000', { seq: 100000 }],
    ['seq -1', { seq: -1 }],
    ['non-integer span', { span: 1.5 }],
    ['string span', { span: '1' }],
    ['type not video/audio', { content_type: 'image/webm' }],
    ['type bad container', { content_type: 'video/ogg' }],
    ['type with junk after', { content_type: 'video/webm;codecs=vp9; evil=1' }],
    ['arrived below floor', { arrived_server_ms: 1_599_999_999_999 }],
    ['arrived far future', { arrived_server_ms: NOW.getTime() + 2 * 86_400_000 }],
    ['arrived non-integer', { arrived_server_ms: 1_700_000_000_000.5 }],
    ['audio track with video type', { track: 'audio', content_type: 'video/webm' }],
    ['av track with audio type', { track: 'av', content_type: 'audio/webm' }],
  ];
  for (const [name, patch] of cases) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_UP, ...patch }, { bearer: 'alice' });
    assertEquals(r.status, 400, name);
    assertEquals(deps.calls.uploadCheck.length, 0, `${name}: db check ran`);
    assertEquals(deps.calls.startResumable.length, 0, `${name}: upload started`);
  }
});

Deno.test('sign-upload: recording gone is 410 and no upload starts', async () => {
  const deps = makeDeps({}, { check: { ok: false, reason: 'gone' } });
  const r = await call(deps, GOOD_UP, { bearer: 'alice' });
  assertEquals(r.status, 410);
  assertEquals(r.body, { error: 'gone' });
  assertEquals(deps.calls.startResumable.length, 0);
});

Deno.test('sign-upload: not the caller\'s device is 403', async () => {
  const deps = makeDeps({}, { check: { ok: false, reason: 'no_device' } });
  const r = await call(deps, GOOD_UP, { bearer: 'alice' });
  assertEquals(r.status, 403);
  assertEquals(deps.calls.startResumable.length, 0);
});

Deno.test('sign-upload: container mismatch with the device row is 400', async () => {
  const deps = makeDeps({}, { check: { ok: true, container: 'webm' } });
  const r = await call(deps, { ...GOOD_UP, content_type: 'video/mp4' }, { bearer: 'alice' });
  assertEquals(r.status, 400);
  assertEquals(deps.calls.startResumable.length, 0);
});

Deno.test('sign-upload: success names the object from the verified user, ignoring the body', async () => {
  const deps = makeDeps();
  const r = await call(deps, { ...GOOD_UP, user_id: OTHER, userId: OTHER, object: 'evil/path' }, { bearer: 'alice' });
  assertEquals(r.status, 200);
  const object = `${REC}/${USER}/${DEV}/av/0003/000012.webm`;
  assertEquals(r.body, { upload_url: 'https://storage.example/session-xyz', object });
  assertEquals(deps.calls.uploadCheck, [[REC, DEV]]);
  assertEquals(deps.calls.startResumable.length, 1);
  assertEquals(deps.calls.startResumable[0].object, object);
  assertEquals(deps.calls.startResumable[0].origin, 'http://localhost:5001');
  assertEquals(deps.calls.startResumable[0].type, 'video/webm;codecs=vp9,opus');
});

Deno.test('sign-upload: arrived_server_ms becomes metadata, null and absent give empty metadata', async () => {
  const ms = 1_700_000_000_000;
  const a = makeDeps();
  await call(a, { ...GOOD_UP, arrived_server_ms: ms }, { bearer: 'alice' });
  assertEquals(a.calls.startResumable[0].metadata, { arrived_server_ms: String(ms) });

  const b = makeDeps();
  const rb = await call(b, { ...GOOD_UP, arrived_server_ms: null }, { bearer: 'alice' });
  assertEquals(rb.status, 200);
  assertEquals(b.calls.startResumable[0].metadata, {});

  const c = makeDeps();
  await call(c, GOOD_UP, { bearer: 'alice' });
  assertEquals(c.calls.startResumable[0].metadata, {});
});

Deno.test('sign-upload: audio track with audio type and mp4 container works', async () => {
  const deps = makeDeps({}, { check: { ok: true, container: 'mp4' } });
  const r = await call(deps, { ...GOOD_UP, track: 'audio', content_type: 'audio/mp4', span: 0, seq: 0 }, { bearer: 'alice' });
  assertEquals(r.status, 200);
  assertEquals(r.body.object, `${REC}/${USER}/${DEV}/audio/0000/000000.mp4`);
});

Deno.test('sign-upload: bucket failure is 502 with no URL in the body', async () => {
  const deps = makeDeps();
  deps.bucket.startResumable = () => Promise.reject(new Error('gcs exploded https://secret.example/token=abc'));
  const r = await call(deps, GOOD_UP, { bearer: 'alice' });
  assertEquals(r.status, 502);
  assertEquals(r.body, { error: 'storage unavailable' });
  assertEquals(JSON.stringify(r.body).includes('http'), false);
});

// ── sign-download ───────────────────────────────────────────────────────────

const OUT = `${REC}/out/combined.mp4`;

Deno.test('sign-download: requires auth', async () => {
  const deps = makeDeps();
  const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 0 });
  assertEquals(r.status, 401);
  assertEquals(deps.calls.outputs.length, 0);
});

Deno.test('sign-download: bad uuid or index outside 0..99 is 400', async () => {
  for (const patch of [{ recording_id: 'nope' }, { index: -1 }, { index: 100 }, { index: 1.5 }, { index: '0' }]) {
    const deps = makeDeps({}, { outputs: [{ object: OUT, kind: 'combined' }] });
    const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 0, ...patch }, { bearer: 'alice' });
    assertEquals(r.status, 400, JSON.stringify(patch));
    assertEquals(deps.calls.signDownload.length, 0);
  }
});

Deno.test('sign-download: outputs null (not readable) is 404', async () => {
  const deps = makeDeps({}, { outputs: null });
  const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 0 }, { bearer: 'alice' });
  assertEquals(r.status, 404);
  assertEquals(deps.calls.signDownload.length, 0);
});

Deno.test('sign-download: index past the outputs is 404', async () => {
  const deps = makeDeps({}, { outputs: [{ object: OUT, kind: 'combined' }] });
  const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 5 }, { bearer: 'alice' });
  assertEquals(r.status, 404);
});

Deno.test('sign-download: objects outside this recording\'s out folder or with .. are 404 and never signed', async () => {
  const bad = [
    `${OTHER}/out/combined.mp4`,
    `${REC}/${USER}/${DEV}/av/0000/000000.webm`,
    `${REC}/out/../${OTHER}/out/combined.mp4`,
    `${REC}/outside/combined.mp4`,
  ];
  for (const object of bad) {
    const deps = makeDeps({}, { outputs: [{ object, kind: 'combined' }] });
    const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 0 }, { bearer: 'alice' });
    assertEquals(r.status, 404, object);
    assertEquals(deps.calls.signDownload.length, 0, object);
  }
  const noObject = makeDeps({}, { outputs: [{ kind: 'combined' }] });
  assertEquals((await call(noObject, { mode: 'sign-download', recording_id: REC, index: 0 }, { bearer: 'alice' })).status, 404);
});

Deno.test('sign-download: success signs for six hours, under a plain name when the app sends none', async () => {
  const deps = makeDeps({}, { outputs: [{ object: OUT, kind: 'combined' }] });
  const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 0 }, { bearer: 'alice' });
  assertEquals(r.status, 200);
  assertEquals(r.body, { url: 'https://storage.example/signed-get', expires_in: 21600 });
  assertEquals(deps.calls.signDownload, [{ object: OUT, fileName: 'Call recording.mp4', ttl: 21600 }]);
});

Deno.test('sign-download: a separate video is saved under the name the app sends', async () => {
  const track = `${REC}/out/track-1.mp4`;
  const deps = makeDeps({}, { outputs: [{ object: OUT, kind: 'combined' }, { object: track, kind: 'track' }] });
  const r = await call(deps, { mode: 'sign-download', recording_id: REC, index: 1, file_name: 'Ann Lee 2026-12-14 Bob' }, { bearer: 'alice' });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.signDownload, [{ object: track, fileName: 'Ann Lee 2026-12-14 Bob.mp4', ttl: 21600 }]);
});

// ── tick ────────────────────────────────────────────────────────────────────

function device(): DeviceToVerify {
  return {
    recording_id: REC, user_id: USER, device_id: DEV, container: 'webm', reported_at: '2026-12-09T09:00:00Z',
    spans: [{ track: 'av', span: 0, segments: 2 }, { track: 'audio', span: 0, segments: 1 }],
  };
}
const DEVICE_OBJECTS = [
  `${REC}/${USER}/${DEV}/av/0000/000000.webm`,
  `${REC}/${USER}/${DEV}/av/0000/000001.webm`,
  `${REC}/${USER}/${DEV}/audio/0000/000000.webm`,
];

Deno.test('tick: wrong or missing secret is 401 and no serviceDb call', async () => {
  for (const cron of [null, 'wrong']) {
    const deps = makeDeps();
    const r = await call(deps, { mode: 'tick' }, { cron });
    assertEquals(r.status, 401);
    assertEquals(deps.calls.devicesToVerify.length + deps.calls.expired.length + deps.calls.dueCombine.length, 0);
  }
});

Deno.test('tick: a user JWT is not the cron secret', async () => {
  const deps = makeDeps();
  const r = await call(deps, { mode: 'tick' }, { bearer: 'alice' });
  assertEquals(r.status, 401);
  assertEquals(deps.calls.devicesToVerify.length, 0);
});

Deno.test('tick verify: all expected objects present marks the device complete', async () => {
  const deps = makeDeps({}, { devices: [device()], listResult: DEVICE_OBJECTS });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.list[0].prefix, `${REC}/${USER}/${DEV}/`);
  assertEquals(deps.calls.deviceChecked.length, 1);
  assertEquals(deps.calls.deviceChecked[0].complete, true);
  assertEquals(r.body.verified, 1);
  assertEquals(r.body.finished, 1);
});

Deno.test('tick verify: a missing object marks the device incomplete', async () => {
  const deps = makeDeps({}, { devices: [device()], listResult: DEVICE_OBJECTS.slice(0, 2) });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.deviceChecked[0].complete, false);
  assertEquals(r.body.verified, 1);
  assertEquals(r.body.finished, 0);
});

Deno.test('tick expiry: not yet purged removes every object then marks purged', async () => {
  const objs = [`${REC}/a`, `${REC}/b`, `${REC}/c`];
  const deps = makeDeps({}, { expiredRows: [{ recording_id: REC, purged_at: null }], listResult: objs });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.list[0].prefix, `${REC}/`);
  assertEquals([...deps.calls.remove].sort(), objs);
  assertEquals(deps.calls.markPurged, [REC]);
  assertEquals(deps.calls.purge.length, 0);
  assertEquals(r.body.purged_objects, 3);
  assertEquals(r.body.marked_purged, 1);
});

Deno.test('tick expiry: already purged removes objects again then purges the rows', async () => {
  const deps = makeDeps({}, { expiredRows: [{ recording_id: REC, purged_at: '2026-12-01T00:00:00Z' }], listResult: [`${REC}/a`] });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.remove, [`${REC}/a`]);
  assertEquals(deps.calls.purge, [REC]);
  assertEquals(deps.calls.markPurged.length, 0);
  assertEquals(r.body.rows_purged, 1);
});

Deno.test('tick expiry: a full batch of objects leaves the recording for the next minute', async () => {
  const objs = Array.from({ length: TICK_DELETE_PER_RECORDING }, (_, i) => `${REC}/o${i}`);
  for (const purged_at of [null, '2026-12-01T00:00:00Z']) {
    const deps = makeDeps({}, { expiredRows: [{ recording_id: REC, purged_at }], listResult: objs });
    const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
    assertEquals(deps.calls.remove.length, TICK_DELETE_PER_RECORDING);
    assertEquals(deps.calls.markPurged.length, 0);
    assertEquals(deps.calls.purge.length, 0);
    assertEquals(r.body.purged_objects, TICK_DELETE_PER_RECORDING);
  }
});

Deno.test('tick expiry: a remove failure blocks markPurged and purge and counts an error', async () => {
  for (const purged_at of [null, '2026-12-01T00:00:00Z']) {
    const deps = makeDeps({}, { expiredRows: [{ recording_id: REC, purged_at }], listResult: [`${REC}/a`, `${REC}/b`] });
    deps.bucket.remove = (o) => (o.endsWith('/b') ? Promise.reject(new Error('boom')) : Promise.resolve());
    const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
    assertEquals(deps.calls.markPurged.length, 0);
    assertEquals(deps.calls.purge.length, 0);
    assertEquals(r.body.errors, 1);
  }
});

// ── a deleted account (founder 2026-12-12) ──────────────────────────────────
const PERSON = [`${REC}/${USER}/`, `${REC}/out/track-${USER}-`];

Deno.test('tick erase: the first pass removes the combined video first, then that person\'s segments and tracks, only theirs', async () => {
  const due = { recording_id: REC, user_id: USER, first_pass: true };
  const deps = makeDeps({}, { erasures: [due] });
  deps.bucket.list = (prefix, max) => {
    deps.calls.list.push({ prefix, max });
    return Promise.resolve([`${prefix}x`]);
  };
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.list.map((l) => l.prefix), PERSON);
  assertEquals(deps.calls.remove, [`${REC}/out/combined.mp4`, ...PERSON.map((p) => `${p}x`)]);
  assertEquals(deps.calls.erasureDone, [due]);
  assertEquals(r.body.erased, 1);
});

Deno.test('tick erase: the second pass leaves the rebuilt combined video alone', async () => {
  const due = { recording_id: REC, user_id: USER, first_pass: false };
  const deps = makeDeps({}, { erasures: [due] });
  await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.remove, []);
  assertEquals(deps.calls.erasureDone, [due]);
});

Deno.test('tick erase: a failed or unfinished deletion is not marked done', async () => {
  const due = { recording_id: REC, user_id: USER, first_pass: true };
  const failing = makeDeps({}, { erasures: [due], listResult: [`${REC}/${USER}/a`] });
  failing.bucket.remove = () => Promise.reject(new Error('boom'));
  const r = await call(failing, { mode: 'tick' }, { cron: SECRET });
  assertEquals(failing.calls.erasureDone, []);
  assertEquals(r.body.errors, 1);
  const full = makeDeps({}, { erasures: [due], listResult: Array.from({ length: TICK_DELETE_PER_RECORDING }, (_, i) => `${REC}/${USER}/o${i}`) });
  await call(full, { mode: 'tick' }, { cron: SECRET });
  assertEquals(full.calls.erasureDone, []);
});

Deno.test('tick erase: an id that is not one never becomes a prefix', async () => {
  const deps = makeDeps({}, { erasures: [{ recording_id: REC, user_id: '', first_pass: false }] });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.list, []);
  assertEquals(r.body.errors, 1);
});

Deno.test('tick combine: claim returning null starts nothing', async () => {
  const deps = makeDeps({}, { dueIds: [REC], manifest: null });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.claim.length, 1);
  assertEquals(deps.calls.startCombine.length, 0);
  assertEquals(r.body.combines_started, 0);
});

Deno.test('tick combine: a claimed run starts and is counted', async () => {
  const manifest = { run_id: RUN, recording_id: REC };
  const deps = makeDeps({}, { dueIds: [REC], manifest });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.startCombine, [manifest]);
  assertEquals(r.body.combines_started, 1);
  assertEquals(r.body.combines_failed, 0);
  assertEquals(deps.calls.combineDone.length, 0);
});

Deno.test('tick combine: startCombine throwing marks the claimed run failed', async () => {
  const deps = makeDeps({}, { dueIds: [REC], manifest: { run_id: RUN } });
  deps.startCombine = () => Promise.reject(new Error('job down'));
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.combineDone, [{ rec: REC, run: RUN, ok: false, outputs: null, ff: null }]);
  assertEquals(r.body.combines_failed, 1);
  assertEquals(r.body.combines_started, 0);
  assertEquals(r.body.errors, 1);
});

Deno.test('tick: as_of is the date every stage runs as of; default is now()', async () => {
  const asOf = '2027-01-01T00:00:00.000Z';
  const deps = makeDeps();
  await call(deps, { mode: 'tick', as_of: asOf }, { cron: SECRET });
  assertEquals(deps.calls.devicesToVerify[0].toISOString(), asOf);
  assertEquals(deps.calls.expired[0].toISOString(), asOf);
  assertEquals(deps.calls.dueCombine[0].toISOString(), asOf);

  const claimed = makeDeps({}, { dueIds: [REC], manifest: { run_id: RUN } });
  await call(claimed, { mode: 'tick', as_of: asOf }, { cron: SECRET });
  assertEquals(claimed.calls.claim[0][1].toISOString(), asOf);

  const dflt = makeDeps();
  await call(dflt, { mode: 'tick', as_of: 'garbage' }, { cron: SECRET });
  assertEquals(dflt.calls.expired[0].getTime(), NOW.getTime());
});

Deno.test('tick (review r1, Opus 10): as_of is ignored where it is not allowed (production)', async () => {
  const deps = makeDeps({ allowAsOf: false });
  await call(deps, { mode: 'tick', as_of: '2100-01-01T00:00:00.000Z' }, { cron: SECRET });
  assertEquals(deps.calls.expired[0].getTime(), NOW.getTime());
  assertEquals(deps.calls.devicesToVerify[0].getTime(), NOW.getTime());
});

Deno.test('tick verify (review r1, Opus 1): a report promising more than 4800 objects is never listed', async () => {
  const big: DeviceToVerify = { ...device(), spans: [{ track: 'av', span: 0, segments: 2401 }, { track: 'audio', span: 0, segments: 2400 }] };
  const deps = makeDeps({}, { devices: [big, device()], listResult: DEVICE_OBJECTS });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.list.length, 1); // only the normal device
  assertEquals(deps.calls.deviceChecked[0], { device: big, complete: false });
  assertEquals(deps.calls.deviceChecked[1].complete, true);
});

Deno.test('tick verify (founder 2026-12-11): a 180-minute recording on both tracks (2160 objects) is listed and checked', async () => {
  const long: DeviceToVerify = { ...device(), spans: [{ track: 'av', span: 0, segments: 1080 }, { track: 'audio', span: 0, segments: 1080 }] };
  const deps = makeDeps({}, { devices: [long], listResult: [] });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.list.length, 1);
  assertEquals(deps.calls.deviceChecked[0], { device: long, complete: false });
});

Deno.test('tick combine (review r1, Opus 13): a start that timed out stays running, not failed', async () => {
  const deps = makeDeps({
    startCombine: () => Promise.reject(new DOMException('signal timed out', 'TimeoutError')),
  }, { dueIds: [REC], manifest: { run_id: RUN } });
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.combineDone.length, 0);
  assertEquals(r.body.combines_failed, 0);
  assertEquals(r.body.errors, 1);
});

Deno.test('tick: one stage throwing does not stop the later stages', async () => {
  const deps = makeDeps({}, {
    expiredRows: [{ recording_id: REC, purged_at: null }], listResult: [`${REC}/a`],
    dueIds: [REC], manifest: { run_id: RUN },
  });
  deps.serviceDb.devicesToVerify = () => Promise.reject(new Error('verify down'));
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.markPurged, [REC]);
  assertEquals(deps.calls.startCombine.length, 1);
  assertEquals((r.body.errors as number) >= 1, true);
});

Deno.test('tick: expiry list failing still lets combine run', async () => {
  const deps = makeDeps({}, { dueIds: [REC], manifest: { run_id: RUN } });
  deps.serviceDb.expired = () => Promise.reject(new Error('expired down'));
  const r = await call(deps, { mode: 'tick' }, { cron: SECRET });
  assertEquals(deps.calls.startCombine.length, 1);
  assertEquals((r.body.errors as number) >= 1, true);
});

// ── combine-done ────────────────────────────────────────────────────────────

const COMBINED = { kind: 'combined', object: `${REC}/out/combined.mp4`, bytes: 1234 };
const TRACK = { kind: 'track', object: `${REC}/out/track-1.mp4`, bytes: 99, user_id: USER, device_id: DEV, label: 'Alice' };
const GOOD_DONE = { mode: 'combine-done', recording_id: REC, run_id: RUN, ok: true, outputs: [COMBINED, TRACK] };

Deno.test('combine-done: bad recording or run uuid, or non-boolean ok, is 400', async () => {
  for (const patch of [{ run_id: 'x' }, { recording_id: 'x' }, { ok: 'yes' }, { first_frame_ms: 5 }]) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_DONE, ...patch });
    assertEquals(r.status, 400, JSON.stringify(patch));
    assertEquals(deps.calls.combineDone.length, 0);
  }
});

Deno.test('combine-done: ok true with empty or missing outputs is 400', async () => {
  for (const outputs of [[], undefined, 'nope']) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_DONE, outputs });
    assertEquals(r.status, 400);
    assertEquals(deps.calls.combineDone.length, 0);
  }
});

Deno.test('combine-done: an output outside this recording\'s out folder is 400', async () => {
  const bad = [
    { ...COMBINED, object: `${OTHER}/out/combined.mp4` },
    { ...COMBINED, object: `${REC}/${USER}/${DEV}/av/0000/000000.webm` },
    { ...COMBINED, object: `${REC}/out/../x.mp4` },
    { ...COMBINED, kind: 'other' },
    { ...COMBINED, bytes: -1 },
    { ...COMBINED, bytes: 1.5 },
  ];
  for (const o of bad) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_DONE, outputs: [COMBINED, o] });
    assertEquals(r.status, 400, JSON.stringify(o));
    assertEquals(deps.calls.combineDone.length, 0);
  }
});

Deno.test('combine-done: a track without a valid user_id and device_id is 400', async () => {
  const bad = [
    { ...TRACK, user_id: undefined },
    { ...TRACK, user_id: 'not-uuid' },
    { ...TRACK, device_id: undefined },
    { ...TRACK, device_id: 'short' },
  ];
  for (const o of bad) {
    const deps = makeDeps();
    const r = await call(deps, { ...GOOD_DONE, outputs: [o] });
    assertEquals(r.status, 400, JSON.stringify(o));
  }
});

Deno.test('combine-done: serviceDb false is 409, true is 200', async () => {
  const no = makeDeps({}, { combineDoneResult: false });
  const r1 = await call(no, GOOD_DONE);
  assertEquals(r1.status, 409);
  assertEquals(r1.body, { ok: false });

  const yes = makeDeps({}, { combineDoneResult: true });
  const r2 = await call(yes, GOOD_DONE);
  assertEquals(r2.status, 200);
  assertEquals(r2.body, { ok: true });
});

Deno.test('combine-done: ok false passes outputs null even when outputs are sent', async () => {
  const deps = makeDeps();
  const r = await call(deps, { ...GOOD_DONE, ok: false, outputs: [COMBINED] });
  assertEquals(r.status, 200);
  assertEquals(deps.calls.combineDone[0].ok, false);
  assertEquals(deps.calls.combineDone[0].outputs, null);
  assertEquals(deps.calls.combineDone[0].ff, null);
});

Deno.test('combine-done: unknown output fields are stripped and first_frame_ms is forwarded', async () => {
  const deps = makeDeps();
  const ff = 1_700_000_000_000;
  const r = await call(deps, {
    ...GOOD_DONE,
    first_frame_ms: ff,
    outputs: [{ ...COMBINED, extra: 'x', url: 'https://evil' }, { ...TRACK, extra: 'y', secret: 'z' }],
  });
  assertEquals(r.status, 200);
  const sent = deps.calls.combineDone[0];
  assertEquals(sent.rec, REC);
  assertEquals(sent.run, RUN);
  assertEquals(sent.ff, ff);
  assertEquals(sent.outputs, [
    { kind: 'combined', object: COMBINED.object, bytes: 1234 },
    { kind: 'track', object: TRACK.object, bytes: 99, user_id: USER, device_id: DEV, label: 'Alice' },
  ]);
});

// ── pure helpers ────────────────────────────────────────────────────────────

Deno.test('segmentObject pads span to 4 and seq to 6 digits', () => {
  assertEquals(segmentObject(REC, USER, DEV, 'av', 3, 12, 'webm'), `${REC}/${USER}/${DEV}/av/0003/000012.webm`);
  assertEquals(segmentObject(REC, USER, DEV, 'audio', 9999, 99999, 'mp4'), `${REC}/${USER}/${DEV}/audio/9999/099999.mp4`);
  assertEquals(segmentObject(REC, USER, DEV, 'av', 0, 0, 'webm'), `${REC}/${USER}/${DEV}/av/0000/000000.webm`);
});

Deno.test('expectedObjects lists every segment of every span', () => {
  const out = expectedObjects(REC, USER, DEV, 'webm', [
    { track: 'av', span: 0, segments: 2 },
    { track: 'audio', span: 0, segments: 1 },
    { track: 'av', span: 1, segments: 0 },
  ]);
  assertEquals(out, DEVICE_OBJECTS);
  assertEquals(expectedObjects(REC, USER, DEV, 'mp4', []), []);
});

Deno.test('downloadName: any script stays; paths, quotes, control and direction characters go; nothing left gets a plain name', () => {
  assertEquals(downloadName('Аня 2026-12-14', 0), 'Аня 2026-12-14.mp4');
  assertEquals(downloadName('../../etc/a"b\r\nX: y\u202e', 0), 'etc a bX y.mp4');
  assertEquals(downloadName('x'.repeat(500), 0).length, 124);
  for (const bad of [undefined, 7, '', ' .. ', '///']) assertEquals(downloadName(bad, 0), 'Call recording.mp4');
  assertEquals(downloadName(null, 2), 'Call recording 2.mp4');
});

Deno.test('attachmentHeader: a plain name and the real one in UTF-8', () => {
  assertEquals(attachmentHeader("Аня O'Neil.mp4"), "attachment; filename=\"___ O'Neil.mp4\"; filename*=UTF-8''%D0%90%D0%BD%D1%8F%20O%27Neil.mp4");
});
