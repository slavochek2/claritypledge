/**
 * P1799 — the recording segment store against a REAL IndexedDB in Chromium (no fake-indexeddb).
 *
 *   npx playwright test --config e2e/offline/playwright.config.ts e2e/offline/p1799-segment-store.spec.ts
 *
 * src/lib/recording/segment-store.ts is bundled to an IIFE with the repo's esbuild (into the test's output dir, never the
 * repo) and injected into a bare page on the harness origin (/__bench/health), which has no app and no service worker.
 * Each test uses its own browser context, so IndexedDB starts empty.
 */
import { test, expect, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { BASE_URL, REPO_ROOT } from './harness';

let bundle = '';
const errors: string[] = [];

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.beforeAll(({}, testInfo) => {
  bundle = testInfo.outputPath('p1799-segment-store.iife.js');
  execFileSync(
    path.join(REPO_ROOT, 'node_modules/.bin/esbuild'),
    [
      path.join(REPO_ROOT, 'src/lib/recording/segment-store.ts'),
      '--bundle',
      '--format=iife',
      '--global-name=P1799Store',
      '--target=es2020',
      `--outfile=${bundle}`,
    ],
    { cwd: REPO_ROOT, stdio: ['ignore', 'ignore', 'inherit'] },
  );
});

async function openPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await load(page);
  return page;
}

async function load(page: Page) {
  await page.goto('/__bench/health');
  await page.addScriptTag({ path: bundle });
}

const USER_A = 'user-id-1234';
const USER_B = 'user-id-5678';

// Everything below runs in the page. `S` is the bundled module.
type Win = { P1799Store: typeof import('../../src/lib/recording/segment-store') };

test('smoke: page loads and has no console errors', async ({ browser }) => {
  const page = await openPage(browser);
  expect(await page.evaluate(() => typeof (window as unknown as Win).P1799Store.SegmentStore)).toBe('function');
  expect(await page.evaluate(() => typeof indexedDB)).toBe('object');
  await page.context().close();
  expect(errors).toEqual([]);
});

test('1: three segments of one span persist, come back in upload order, bytes intact', async ({ browser }) => {
  const page = await openPage(browser);
  const out = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    const results: string[] = [];
    // Saved out of order on purpose: seq 2, 0, 1.
    for (const seq of [2, 0, 1]) {
      const blob = new Blob([new Uint8Array([seq, seq + 10, seq + 20])], { type: 'video/webm' });
      results.push(
        await store.save(
          { userId: user, recordingId: 'rec-1', deviceId: 'dev-1', track: 'av', span: 0, seq, mime: 'video/webm', arrivedServerMs: 1000 + seq, storedAt: 5000 + seq },
          blob,
        ),
      );
    }
    const pending = await store.pending(user);
    const bytes: number[][] = [];
    for (const m of pending) {
      const rec = await store.get(m);
      bytes.push(rec ? [...new Uint8Array(await rec.blob.arrayBuffer())] : []);
    }
    return { results, seqs: pending.map((m) => m.seq), bytes, degraded: store.degraded };
  }, [USER_A]);
  expect(out.results).toEqual(['persisted', 'persisted', 'persisted']);
  expect(out.seqs).toEqual([0, 1, 2]);
  expect(out.bytes).toEqual([[0, 10, 20], [1, 11, 21], [2, 12, 22]]);
  expect(out.degraded).toBe(false);
  await page.context().close();
});

test('2: segments survive a reload and a brand new store reads them with the same metadata', async ({ browser }) => {
  const page = await openPage(browser);
  const saved = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    return store.save(
      { userId: user, recordingId: 'rec-1', deviceId: 'dev-1', track: 'audio', span: 1, seq: 0, mime: 'audio/webm;codecs=opus', arrivedServerMs: 424242, storedAt: 7000 },
      new Blob([new Uint8Array([9, 8, 7, 6])], { type: 'audio/webm' }),
    );
  }, [USER_A]);
  expect(saved).toBe('persisted');

  await load(page); // reload: a new document, a new module instance
  const out = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    const pending = await store.pending(user);
    const rec = pending[0] ? await store.get(pending[0]) : null;
    return { pending, bytes: rec ? [...new Uint8Array(await rec.blob.arrayBuffer())] : null };
  }, [USER_A]);
  expect(out.pending).toHaveLength(1);
  expect(out.pending[0]).toMatchObject({
    userId: USER_A,
    recordingId: 'rec-1',
    deviceId: 'dev-1',
    track: 'audio',
    span: 1,
    seq: 0,
    mime: 'audio/webm;codecs=opus',
    arrivedServerMs: 424242,
    bytes: 4,
    storedAt: 7000,
  });
  expect(out.bytes).toEqual([9, 8, 7, 6]);
  await page.context().close();
});

test("3: another user's id sees none of user A's segments", async ({ browser }) => {
  const page = await openPage(browser);
  const out = await page.evaluate(async ([a, b]) => {
    const S = (window as unknown as Win).P1799Store;
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    await store.save(
      { userId: a, recordingId: 'rec-1', deviceId: 'dev-1', track: 'av', span: 0, seq: 0, mime: 'video/webm', arrivedServerMs: null, storedAt: 1 },
      new Blob([new Uint8Array([1])]),
    );
    return { forA: (await store.pending(a)).length, forB: (await store.pending(b)).length };
  }, [USER_A, USER_B]);
  expect(out).toEqual({ forA: 1, forB: 0 });
  await page.context().close();
});

test('4: remove() and removeRecording() delete exactly what they name', async ({ browser }) => {
  const page = await openPage(browser);
  const out = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const mk = (recordingId: string, seq: number) => ({
      userId: user, recordingId, deviceId: 'dev-1', track: 'av' as const, span: 0, seq, mime: 'video/webm', arrivedServerMs: null, storedAt: 10 + seq,
    });
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    for (const seq of [0, 1, 2]) await store.save(mk('rec-1', seq), new Blob([new Uint8Array([seq])]));
    for (const seq of [0, 1]) await store.save(mk('rec-2', seq), new Blob([new Uint8Array([seq])]));
    const label = async (s: InstanceType<typeof S.SegmentStore>) => (await s.pending(user)).map((m) => `${m.recordingId}#${m.seq}`).sort();
    await store.remove(mk('rec-1', 1));
    const afterRemove = await label(store);
    const removed = await store.removeRecording(user, 'rec-1');
    const afterRecording = await label(store);
    // A fresh store (nothing hidden in this tab's memory) must see the same thing: the deletes reached IndexedDB.
    const fresh = await label(new S.SegmentStore(new S.IndexedDBSegmentBackend()));
    return { afterRemove, removed, afterRecording, fresh };
  }, [USER_A]);
  expect(out.afterRemove).toEqual(['rec-1#0', 'rec-1#2', 'rec-2#0', 'rec-2#1']);
  expect(out.removed).toBe(2);
  expect(out.afterRecording).toEqual(['rec-2#0', 'rec-2#1']);
  expect(out.fresh).toEqual(['rec-2#0', 'rec-2#1']);
  await page.context().close();
});

test('5: purgeOld drops segments older than LOCAL_MAX_AGE_MS and keeps newer ones', async ({ browser }) => {
  const page = await openPage(browser);
  const out = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const now = Date.now();
    const mk = (seq: number, storedAt: number) => ({
      userId: user, recordingId: 'rec-1', deviceId: 'dev-1', track: 'av' as const, span: 0, seq, mime: 'video/webm', arrivedServerMs: null, storedAt,
    });
    const store = new S.SegmentStore(new S.IndexedDBSegmentBackend());
    await store.save(mk(0, now - S.LOCAL_MAX_AGE_MS - 60_000), new Blob([new Uint8Array([0])])); // too old
    await store.save(mk(1, now - S.LOCAL_MAX_AGE_MS + 60_000), new Blob([new Uint8Array([1])])); // just inside
    await store.save(mk(2, now), new Blob([new Uint8Array([2])]));
    const purged = await store.purgeOld(now);
    const left = (await new S.SegmentStore(new S.IndexedDBSegmentBackend()).pending(user)).map((m) => m.seq).sort();
    return { purged, left };
  }, [USER_A]);
  expect(out.purged).toBe(1);
  expect(out.left).toEqual([1, 2]);
  await page.context().close();
});

test("6: without IndexedDB a save goes to memory, and past the memory cap it answers 'full'", async ({ browser }) => {
  const page = await openPage(browser);
  const out = await page.evaluate(async ([user]) => {
    const S = (window as unknown as Win).P1799Store;
    const mk = (seq: number) => ({
      userId: user, recordingId: 'rec-1', deviceId: 'dev-1', track: 'av' as const, span: 0, seq, mime: 'video/webm', arrivedServerMs: null, storedAt: 1,
    });
    const noIdb = new S.SegmentStore(null);
    const memory = await noIdb.save(mk(0), new Blob([new Uint8Array(100)]));
    const memoryPending = (await noIdb.pending(user)).length;

    const tiny = new S.SegmentStore(null, 10);
    const fits = await tiny.save(mk(0), new Blob([new Uint8Array(6)]));
    const over = await tiny.save(mk(1), new Blob([new Uint8Array(6)]));
    return { memory, memoryPending, degraded: noIdb.degraded, fits, over, tinyBytes: tiny.memoryBytes, tinyPending: (await tiny.pending(user)).length };
  }, [USER_A]);
  expect(out.memory).toBe('memory');
  expect(out.memoryPending).toBe(1);
  expect(out.degraded).toBe(true);
  expect(out.fits).toBe('memory');
  expect(out.over).toBe('full');
  expect(out.tinyBytes).toBe(6);
  expect(out.tinyPending).toBe(1);
  await page.context().close();
});

test('no console errors or page errors across the file', () => {
  expect(errors).toEqual([]);
});
