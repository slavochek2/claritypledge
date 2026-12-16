import { createClient } from '@supabase/supabase-js';
import { resolveAllowedOrigin } from '../_shared/cors.ts';
import { buildCorsHeaders, serve } from '../_shared/members-only-serve.ts';
import { isProdProject } from '../_shared/nonprod-image-guard.ts';
import { base64, gcpClient } from './gcs.ts';
import { handleCallRecording, type Container, type DeviceToVerify, type ErasureDue, type ServiceDb } from './handler.ts';

// ── Entry point ──────────────────────────────────────────────────────────────
// P1799: studio recording of calls. Everything testable lives in handler.ts and gcs.ts; this file is env, clients and
// the external calls (Postgres RPCs, the bucket, the Cloud Run combine job).
//
// Who may do what is decided by the DATABASE: the upload check runs AS the caller (call_recording_upload_check reads
// auth.uid()), downloads read call_recordings under its row-level security, and the tick's selections and writes are
// service-role-only functions.
//
// Secrets (registered per P834 in .private/docs/edge-function-secrets.md):
//   GCS_RECORDING_SERVICE_ACCOUNT_KEY  the recordings bucket's OWN service account: objectUser on that bucket only, and
//                                      allowed to run the combine job with overrides. Never the shared GCS key.
//   CALL_RECORDING_CRON_SECRET         the x-cron-secret the minute check sends (vault: call_recording_cron_secret). Its own
//                                      name: a leak of the project-wide CRON_SECRET must not open this tick.
//   GCS_RECORDING_BUCKET               the private recordings bucket (TEST: claritypledge-recordings-test).
//   RECORDING_COMBINE_JOB              the Cloud Run job's full name, projects/<p>/locations/<r>/jobs/<name>. Optional: without
//                                      it a due combine is claimed and marked failed (retried later), never silently skipped.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GCS_KEY = Deno.env.get('GCS_RECORDING_SERVICE_ACCOUNT_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CALL_RECORDING_CRON_SECRET') ?? '';
const BUCKET = Deno.env.get('GCS_RECORDING_BUCKET') ?? '';
const COMBINE_JOB = Deno.env.get('RECORDING_COMBINE_JOB') ?? '';
const JOB_RE = /^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const service = createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

let gcp: ReturnType<typeof gcpClient> | null = null;
const google = () => (gcp ??= gcpClient(JSON.parse(GCS_KEY), BUCKET));

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await service.rpc(name, args);
  if (error) throw new Error(`${name} failed: ${error.code ?? ''}`.trim());
  return data as T;
}

const serviceDb: ServiceDb = {
  devicesToVerify: (now, limit) => rpc<DeviceToVerify[]>('call_recording_devices_to_verify', { p_now: now.toISOString(), p_limit: limit })
    .then((rows) => rows ?? []),
  deviceChecked: async (d, complete) => {
    await rpc('call_recording_device_checked', {
      p_recording: d.recording_id, p_user: d.user_id, p_device: d.device_id, p_reported_at: d.reported_at, p_complete: complete,
    });
  },
  expired: (now) => rpc<Array<{ recording_id: string; purged_at: string | null }>>('call_recordings_expired', { p_now: now.toISOString() })
    .then((rows) => rows ?? []),
  markPurged: async (id) => { await rpc('call_recording_mark_purged', { p_recording: id }); },
  purge: async (id) => { await rpc('call_recording_purge', { p_recording: id }); },
  erasuresDue: (now) => rpc<ErasureDue[]>('call_recording_erasures_due', { p_now: now.toISOString() }).then((rows) => rows ?? []),
  erasureDone: async (e) => {
    await rpc('call_recording_erasure_done', { p_recording: e.recording_id, p_user: e.user_id, p_first_pass: e.first_pass });
  },
  dueCombine: (now) => rpc<Array<{ recording_id: string }>>('call_recordings_due_combine', { p_now: now.toISOString() })
    .then((rows) => (rows ?? []).map((r) => r.recording_id)),
  claim: (id, now) => rpc<Record<string, unknown> | null>('call_recording_combine_claim', { p_recording: id, p_now: now.toISOString() }),
  combineDone: (id, run, ok, outputs, ff) => rpc<boolean>('call_recording_combine_done', {
    p_recording: id, p_run: run, p_ok: ok, p_outputs: outputs, p_first_frame_ms: ff,
  }),
};

/** Starts one run of the combine job with this recording's manifest (Cloud Run Admin API v2, jobs:run with overrides). */
async function startCombine(manifest: Record<string, unknown>): Promise<void> {
  if (!JOB_RE.test(COMBINE_JOB)) throw new Error('combine job not configured');
  const b64 = base64(new TextEncoder().encode(JSON.stringify(manifest)));
  const res = await fetch(`https://run.googleapis.com/v2/${COMBINE_JOB}:run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await google().accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ overrides: { containerOverrides: [{ env: [{ name: 'MANIFEST_B64', value: b64 }] }] } }),
    signal: AbortSignal.timeout(20_000),
  });
  await res.body?.cancel();
  if (!res.ok) throw new Error(`combine job run returned ${res.status}`);
}

function timingSafeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// P1809 D14: a guest's device records nothing and a guest downloads nothing, so a guest is refused here.
serve((req: Request) =>
  handleCallRecording(req, {
    corsHeaders: buildCorsHeaders(req),
    origin: resolveAllowedOrigin(req),
    envReady: !!(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && GCS_KEY && CRON_SECRET && BUCKET),
    getUserId: async (token) => {
      const { data: { user }, error } = await createClient(SUPABASE_URL, SUPABASE_ANON_KEY).auth.getUser(token);
      return error || !user ? null : user.id;
    },
    callerDb: (token) => {
      const asCaller = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
      return {
        uploadCheck: async (rec, dev) => {
          const { data, error } = await asCaller.rpc('call_recording_upload_check', { p_recording: rec, p_device: dev });
          if (error || !data) throw new Error('upload check failed');
          const d = data as { ok: boolean; reason?: string; container?: Container };
          if (d.ok && (d.container === 'webm' || d.container === 'mp4')) return { ok: true, container: d.container };
          return { ok: false, reason: d.reason === 'gone' ? 'gone' : 'no_device' };
        },
        outputs: async (rec) => {
          const { data, error } = await asCaller.from('call_recordings').select('outputs').eq('id', rec).maybeSingle();
          if (error || !data) return null;
          return Array.isArray(data.outputs) ? data.outputs : [];
        },
      };
    },
    serviceDb,
    bucket: {
      startResumable: (o, t, origin, meta, bytes) => google().bucket.startResumable(o, t, origin, meta, bytes),
      signDownload: (o, name, ttl) => google().bucket.signDownload(o, name, ttl),
      list: (p, max) => google().bucket.list(p, max),
      remove: (o) => google().bucket.remove(o),
    },
    startCombine,
    cronSecretMatches: (given) => !!CRON_SECRET && !!given && timingSafeEqual(given, CRON_SECRET),
    // Review r1 (Opus 10): a leaked cron secret must not be able to expire every recording on the live site at once.
    allowAsOf: SUPABASE_URL !== '' && !isProdProject(SUPABASE_URL),
    now: () => new Date(),
    log: (m) => console.error(`call-recording: ${m}`),
  }),
);
