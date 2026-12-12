/**
 * P1799 §8, §10, §12: one minute's work for the call-recording function (the `tick` mode, behind the cron secret):
 * verify finish reports against the bucket, expire recordings, delete a deleted account's files, start due combine runs. Each step is bounded and keeps
 * going past one recording's failure.
 */
import { combinedObject, expectedObjects, personPrefixes, type HandlerDeps } from './model.ts';

/** Work the tick takes on per run, so one run fits the function's time limit. */
export const TICK_VERIFY_LIMIT = 20;
export const TICK_EXPIRE_LIMIT = 5;
export const TICK_ERASE_LIMIT = 5;
export const TICK_COMBINE_LIMIT = 3;
/** Objects one expiry step deletes per recording per run; the rest wait for the next minute. */
export const TICK_DELETE_PER_RECORDING = 2000;
/** The tick stops taking on new work after this long. */
export const TICK_BUDGET_MS = 90_000;
export interface TickReport {
  verified: number;
  finished: number;
  purged_objects: number;
  marked_purged: number;
  rows_purged: number;
  erased: number;
  combines_started: number;
  combines_failed: number;
  errors: number;
}

/** At most this many objects are listed for one device's report: two tracks at the database's 2400 each (180-minute calls). */
export const MAX_VERIFY_OBJECTS = 4800;

/** The run call gave up waiting; the job may still have started. */
function timedOut(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError');
}

interface TickCtx {
  deps: HandlerDeps;
  asOf: Date;
  inBudget: () => boolean;
  r: TickReport;
  fail: (what: string, e: unknown) => void;
}

/** 1. Finish reports against the bucket (§8). */
async function verifyStep({ deps, asOf, inBudget, r, fail }: TickCtx): Promise<void> {
  try {
    for (const d of await deps.serviceDb.devicesToVerify(asOf, TICK_VERIFY_LIMIT)) {
      if (!inBudget()) break;
      try {
        // The database caps a report at 2400 segments a track (180-minute calls, P1787); a larger list is never built (review r1, Opus 1).
        if (d.spans.reduce((n, sp) => n + sp.segments, 0) > MAX_VERIFY_OBJECTS) {
          await deps.serviceDb.deviceChecked(d, false);
          continue;
        }
        const want = expectedObjects(d.recording_id, d.user_id, d.device_id, d.container, d.spans);
        const have = new Set(await deps.bucket.list(`${d.recording_id}/${d.user_id}/${d.device_id}/`, want.length + 1000));
        const complete = want.every((o) => have.has(o));
        await deps.serviceDb.deviceChecked(d, complete);
        r.verified++;
        if (complete) r.finished++;
      } catch (e) {
        fail('verify', e);
      }
    }
  } catch (e) {
    fail('verify list', e);
  }
}

/** 2. Expiry (§12): delete the objects; first time mark purged, 8 days later delete again and drop the rows. */
async function expireStep({ deps, asOf, inBudget, r, fail }: TickCtx): Promise<void> {
  try {
    for (const x of (await deps.serviceDb.expired(asOf)).slice(0, TICK_EXPIRE_LIMIT)) {
      if (!inBudget()) break;
      try {
        const objects = await deps.bucket.list(`${x.recording_id}/`, TICK_DELETE_PER_RECORDING);
        await runPool(objects, 10, (o) => deps.bucket.remove(o));
        r.purged_objects += objects.length;
        if (objects.length >= TICK_DELETE_PER_RECORDING) continue; // more next minute
        if (x.purged_at === null) {
          await deps.serviceDb.markPurged(x.recording_id);
          r.marked_purged++;
        } else {
          await deps.serviceDb.purge(x.recording_id);
          r.rows_purged++;
        }
      } catch (e) {
        fail('expire', e);
      }
    }
  } catch (e) {
    fail('expire list', e);
  }
}

/** 3. A deleted account (founder 2026-12-12): that person's segments and tracks go, and the first time the combined video,
 *  which the next combine builds again without them. The combined video goes first, so a slow pass overlapping the next
 *  minute's cannot remove a rebuilt one. */
async function eraseStep({ deps, asOf, inBudget, r, fail }: TickCtx): Promise<void> {
  try {
    for (const e of (await deps.serviceDb.erasuresDue(asOf)).slice(0, TICK_ERASE_LIMIT)) {
      if (!inBudget()) break;
      try {
        if (e.first_pass) await deps.bucket.remove(combinedObject(e.recording_id));
        let full = false;
        for (const prefix of personPrefixes(e.recording_id, e.user_id)) {
          const objects = await deps.bucket.list(prefix, TICK_DELETE_PER_RECORDING);
          await runPool(objects, 10, (o) => deps.bucket.remove(o));
          r.purged_objects += objects.length;
          full ||= objects.length >= TICK_DELETE_PER_RECORDING;
        }
        if (full) continue; // more next minute
        await deps.serviceDb.erasureDone(e);
        r.erased++;
      } catch (err) {
        fail('erase', err);
      }
    }
  } catch (err) {
    fail('erase list', err);
  }
}

/** 4. Combine runs (§10). */
async function combineStep({ deps, asOf, inBudget, r, fail }: TickCtx): Promise<void> {
  try {
    for (const id of (await deps.serviceDb.dueCombine(asOf)).slice(0, TICK_COMBINE_LIMIT)) {
      if (!inBudget()) break;
      let manifest: Record<string, unknown> | null = null;
      try {
        manifest = await deps.serviceDb.claim(id, asOf);
        if (!manifest) continue;
        await deps.startCombine(manifest);
        r.combines_started++;
      } catch (e) {
        fail('combine', e);
        // A claimed run that never started is a failed try (retried later, at most 4 tries). A start that only timed out
        // may have started: it stays running, and the 13 h rule (past the job's 12 h timeout) retries it if no result comes (review r1, Opus 13).
        if (manifest && typeof manifest.run_id === 'string' && !timedOut(e)) {
          await deps.serviceDb.combineDone(id, manifest.run_id, false, null, null).catch((e2) => fail('combine fail mark', e2));
          r.combines_failed++;
        }
      }
    }
  } catch (e) {
    fail('combine list', e);
  }
}

/** One minute's work. `as_of` (a test running expiry as of a later date, §12) is honoured only behind the cron secret,
 *  and never in production (deps.allowAsOf). */
export async function runTick(deps: HandlerDeps, body: Record<string, unknown>): Promise<TickReport> {
  const started = Date.now();
  const asOf = deps.allowAsOf && typeof body.as_of === 'string' && !Number.isNaN(Date.parse(body.as_of)) ? new Date(body.as_of) : deps.now();
  const r: TickReport = { verified: 0, finished: 0, purged_objects: 0, marked_purged: 0, rows_purged: 0, erased: 0, combines_started: 0, combines_failed: 0, errors: 0 };
  const ctx: TickCtx = {
    deps,
    asOf,
    r,
    inBudget: () => Date.now() - started < TICK_BUDGET_MS,
    fail: (what, e) => {
      r.errors++;
      deps.log(`tick ${what}: ${e instanceof Error ? e.message : 'failed'}`);
    },
  };
  await verifyStep(ctx);
  await expireStep(ctx);
  await eraseStep(ctx); // before combining: no rebuild starts until that person's files are gone
  await combineStep(ctx);
  return r;
}

async function runPool<T>(items: T[], width: number, fn: (t: T) => Promise<void>): Promise<void> {
  let next = 0;
  let firstError: unknown = null;
  const worker = async () => {
    while (next < items.length) {
      const it = items[next++];
      try {
        await fn(it);
      } catch (e) {
        firstError ??= e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, worker));
  if (firstError) throw firstError;
}
