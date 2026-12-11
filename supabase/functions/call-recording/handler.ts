/**
 * P1799 §8, §10, §12: the call-recording edge function, separated from its Deno.serve wiring (index.ts) so every gate can
 * be exercised with fakes (handler.test.ts).
 *
 * Modes (POST body `mode`):
 *   sign-upload    caller's JWT. Starts a resumable upload of ONE named segment of the caller's own device. The database
 *                  decides (call_recording_upload_check, run AS the caller): 410 'gone' for a deleted, expired, discarded
 *                  or purged recording, so the device deletes its local copy; 403 when the device row is not the caller's.
 *                  The object name is derived here from the checked parts, never taken from the request.
 *   sign-download  caller's JWT. A signed GET (six hours) for one file of a recording the caller may read (RLS on
 *                  call_recordings: present while it recorded, not deleted, not expired). Pressing Download again signs anew.
 *   tick           x-cron-secret (the minute check). Marks devices finished whose reported segments are all in the bucket,
 *                  deletes expired recordings' objects (two steps, see the migration), and starts due combine runs.
 *   combine-done   the combine job. Its credential is the run id it was started with: a random id the database holds only
 *                  while that run is the recording's running combine (call_recording_combine_done checks both).
 * Every gate fails closed. Errors carry statuses and short reasons only, never a URL or a key.
 */

import {
  cleanOutputs, combineHeaderOk, DOWNLOAD_TTL_SECONDS, ERR, isInt, ObjectExistsError, parseSegmentRequest, segmentObject, UUID_RE,
  type CallerDb, type HandlerDeps,
} from './model.ts';
import { runTick } from './tick.ts';

export * from './model.ts';
export * from './tick.ts';

export async function handleCallRecording(req: Request, deps: HandlerDeps): Promise<Response> {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...deps.corsHeaders } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: deps.corsHeaders });
  if (req.method !== 'POST') return json(405, { error: ERR.invalidBody });
  if (!deps.envReady) return json(500, { error: 'Service temporarily unavailable' });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json(400, { error: ERR.invalidBody });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: ERR.invalidBody });

  switch (body.mode) {
    case 'tick': {
      if (!deps.cronSecretMatches(req.headers.get('x-cron-secret'))) return json(401, { error: ERR.unauthorized });
      return json(200, await runTick(deps, body));
    }
    case 'combine-done':
      return json(...(await combineDone(deps, body)));
    case 'sign-upload':
    case 'sign-download': {
      const auth = req.headers.get('Authorization');
      if (!auth?.startsWith('Bearer ')) return json(401, { error: ERR.unauthorized });
      const token = auth.slice('Bearer '.length);
      const userId = await deps.getUserId(token);
      if (!userId) return json(401, { error: ERR.unauthorized });
      const db = deps.callerDb(token);
      return json(...(body.mode === 'sign-upload'
        ? await signUpload(deps, db, userId, body)
        : await signDownload(deps, db, body)));
    }
    default:
      return json(400, { error: ERR.badMode });
  }
}

async function signUpload(deps: HandlerDeps, db: CallerDb, userId: string, b: Record<string, unknown>): Promise<[number, unknown]> {
  const q = parseSegmentRequest(b, deps.now().getTime());
  if (!q) return [400, { error: ERR.badRequest }];
  const check = await db.uploadCheck(q.rec, q.dev);
  if (!check.ok) return check.reason === 'gone' ? [410, { error: ERR.gone }] : [403, { error: ERR.notYours }];
  if (check.container !== q.container) return [400, { error: ERR.badRequest }];

  const object = segmentObject(q.rec, userId, q.dev, q.track, q.span, q.seq, check.container);
  try {
    const uploadUrl = await deps.bucket.startResumable(object, q.type, deps.origin,
      q.arrived !== null ? { arrived_server_ms: String(q.arrived) } : {}, q.bytes);
    return [200, { upload_url: uploadUrl, object }];
  } catch (e) {
    // 409: the segment is already in the bucket, so the device deletes its copy instead of retrying a sign for ever.
    if (e instanceof ObjectExistsError) return [409, { error: ERR.exists }];
    deps.log(`sign-upload: ${e instanceof Error ? e.message : 'failed'}`);
    return [502, { error: ERR.upstream }];
  }
}

function downloadName(kind: string | undefined, index: number): string {
  return `call-recording-${kind === 'combined' ? 'combined' : `track-${index}`}.mp4`;
}

async function signDownload(deps: HandlerDeps, db: CallerDb, b: Record<string, unknown>): Promise<[number, unknown]> {
  const { recording_id: rec, index } = b;
  if (typeof rec !== 'string' || !UUID_RE.test(rec) || !isInt(index, 0, 99)) return [400, { error: ERR.badRequest }];
  const outputs = await db.outputs(rec);
  const o = outputs?.[index as number];
  // Only an object the combine job wrote for THIS recording is ever signed.
  if (!o || typeof o.object !== 'string' || !o.object.startsWith(`${rec}/out/`) || o.object.includes('..')) {
    return [404, { error: ERR.notFound }];
  }
  try {
    const url = await deps.bucket.signDownload(o.object, downloadName(o.kind, index as number), DOWNLOAD_TTL_SECONDS);
    return [200, { url, expires_in: DOWNLOAD_TTL_SECONDS }];
  } catch (e) {
    deps.log(`sign-download: ${e instanceof Error ? e.message : 'failed'}`);
    return [502, { error: ERR.upstream }];
  }
}

/** The combine job's result. Outputs must be files of this recording's own output folder. */
async function combineDone(deps: HandlerDeps, b: Record<string, unknown>): Promise<[number, unknown]> {
  if (!combineHeaderOk(b)) return [400, { error: ERR.badRequest }];
  const rec = b.recording_id as string;
  let clean: unknown = null;
  if (b.ok === true) {
    clean = cleanOutputs(rec, b.outputs);
    if (clean === null) return [400, { error: ERR.badRequest }];
  }
  const ff = typeof b.first_frame_ms === 'number' ? b.first_frame_ms : null;
  const done = await deps.serviceDb.combineDone(rec, b.run_id as string, b.ok as boolean, clean, ff);
  // Not the running run (late, repeated, deleted meanwhile, or a guessed id): nothing changed, and nothing is said why.
  return done ? [200, { ok: true }] : [409, { ok: false }];
}
