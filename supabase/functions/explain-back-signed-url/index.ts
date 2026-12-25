/**
 * @file explain-back-signed-url/index.ts
 * @description P904: In-process V4-signed GCS URLs for letter explain-back audio.
 *
 * Modeled on generate-story-image-url (in-process V4 signing — NOT the external
 * gcs-signed-url Cloud Function, which cannot sign x-goog-content-length-range, P812).
 *
 * Two modes:
 *   - mode: 'upload'   → receiver-only PUT URL, size-capped via x-goog-content-length-range,
 *                        MIME-locked, object key server-derived ({deliveryId}/{storyId}.webm).
 *   - mode: 'playback' → participant-only GET URL for an existing explain-back's audio.
 *
 * Security:
 *   - JWT validated via the Supabase anon client.
 *   - Pair-membership checked server-side (service-role lookup of letter_deliveries →
 *     clarity_letters): upload requires the caller be the delivery's RECEIVER and the story
 *     be one of the letter's own (letter_story_snapshots); playback
 *     requires the caller be a PARTICIPANT (sender or receiver). The DB RLS is the real
 *     gate on the rows; this is the gate on the SIGNATURE — no membership, no URL.
 *   - Audio lives in a PRIVATE bucket (claritypledge-explain-backs), separate from the
 *     ML-training corpus. Short URL expiry.
 */

import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders, preflight, serve } from '../_shared/members-only-serve.ts';
import { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } from '../_shared/supabase-env.ts';

// ── Environment ──────────────────────────────────────────────────────────────

const GCS_SERVICE_ACCOUNT_KEY = Deno.env.get('GCS_SERVICE_ACCOUNT_KEY') ?? '';

// ── Constants ────────────────────────────────────────────────────────────────

const GCS_BUCKET = Deno.env.get('GCS_EXPLAIN_BACK_BUCKET') ?? 'claritypledge-explain-backs';
const SIGNED_URL_EXPIRY_SECONDS = 60 * 60; // 1 hour (spec: TTL <= 1h)
// Confirmed cap 2026-06-10: 3 min audio @ ~128 kbps opus ≈ 2.9 MB → cap 5 MB.
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const CONTENT_LENGTH_RANGE = `1,${MAX_FILE_SIZE}`;

const ALLOWED_MIME_TYPES = new Set([
  'audio/webm',
  'audio/webm;codecs=opus',
  'audio/mp4',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Types ────────────────────────────────────────────────────────────────────

interface UploadRequest {
  mode: 'upload';
  deliveryId: string;
  storyId: string;
  contentType: string;
}

interface PlaybackRequest {
  mode: 'playback';
  explainBackId: string;
}

type RequestBody = UploadRequest | PlaybackRequest;

interface GcsServiceAccountKey {
  client_email: string;
  private_key: string;
}

// ── GCS V4 signing (shared by PUT and GET) ─────────────────────────────────────

async function importPrivateKey(pem: string): Promise<CryptoKey> {
  const pemContents = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\n/g, '');
  const binaryDer = Uint8Array.from(atob(pemContents), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey(
    'pkcs8',
    binaryDer.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

function bufferToHex(buffer: Uint8Array): string {
  return Array.from(buffer).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function signRsa256(key: CryptoKey, data: string): Promise<string> {
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
  return bufferToHex(new Uint8Array(signature));
}

async function sha256Hex(data: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return bufferToHex(new Uint8Array(hash));
}

function rfc3986Encode(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function formatTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function formatDate(date: Date): string {
  return formatTimestamp(date).slice(0, 8);
}

/**
 * Generate a GCS V4 signed URL for a given HTTP method and extension headers.
 * https://cloud.google.com/storage/docs/authentication/signatures#process
 */
async function generateV4SignedUrl(params: {
  method: 'PUT' | 'GET';
  bucket: string;
  objectPath: string;
  extensionHeaders: Record<string, string>;
  serviceAccountEmail: string;
  privateKey: CryptoKey;
  expirationSeconds: number;
}): Promise<string> {
  const { method, bucket, objectPath, extensionHeaders, serviceAccountEmail, privateKey, expirationSeconds } = params;

  const now = new Date();
  const timestamp = formatTimestamp(now);
  const datestamp = formatDate(now);
  const credentialScope = `${datestamp}/auto/storage/goog4_request`;
  const credential = `${serviceAccountEmail}/${credentialScope}`;

  const sortedHeaderKeys = Object.keys(extensionHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${extensionHeaders[k]}`).join('\n') + '\n';
  const signedHeaders = sortedHeaderKeys.join(';');

  const queryParams: Record<string, string> = {
    'X-Goog-Algorithm': 'GOOG4-RSA-SHA256',
    'X-Goog-Credential': credential,
    'X-Goog-Date': timestamp,
    'X-Goog-Expires': String(expirationSeconds),
    'X-Goog-SignedHeaders': signedHeaders,
  };

  const sortedQueryKeys = Object.keys(queryParams).sort();
  const canonicalQueryString = sortedQueryKeys
    .map((k) => `${rfc3986Encode(k)}=${rfc3986Encode(queryParams[k])}`)
    .join('&');

  const canonicalResource = `/${bucket}/${objectPath}`;
  const canonicalRequest = [
    method,
    canonicalResource,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const canonicalRequestHash = await sha256Hex(canonicalRequest);
  const stringToSign = ['GOOG4-RSA-SHA256', timestamp, credentialScope, canonicalRequestHash].join('\n');
  const signature = await signRsa256(privateKey, stringToSign);

  return `https://storage.googleapis.com${canonicalResource}?${canonicalQueryString}&X-Goog-Signature=${signature}`;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function json(body: unknown, status: number, corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders },
  });
}

const AUDIO_OBJECT_SUFFIX = '.webm';

/** The object that holds one delivery's recording for one story. Ids are written in lower case. */
function ownObjectPath(deliveryId: string, storyId: string): string {
  return `${deliveryId.toLowerCase()}/${storyId.toLowerCase()}${AUDIO_OBJECT_SUFFIX}`;
}

/**
 * The object a playback link names: always the row's own. Object names are case-sensitive and
 * earlier uploads were named with the request's spelling of the two ids, so when the stored
 * location is exactly the row's own object in another letter case, that spelling is the one
 * signed. Any other stored value is ignored and the path is built from the row's ids.
 */
function playbackObjectPath(deliveryId: string, storyId: string, storedPath: string): string {
  const own = ownObjectPath(deliveryId, storyId);
  const prefix = `gs://${GCS_BUCKET}/`;
  if (!storedPath.startsWith(prefix)) return own;
  const stored = storedPath.slice(prefix.length);
  if (!stored.endsWith(AUDIO_OBJECT_SUFFIX)) return own;
  const sameIds = stored.slice(0, -AUDIO_OBJECT_SUFFIX.length).toLowerCase() === own.slice(0, -AUDIO_OBJECT_SUFFIX.length);
  return sameIds ? stored : own;
}

/**
 * The object to sign for one explain-back's playback, or the refusal to answer with.
 *
 * Reads the row bound to the delivery the caller was just checked against, so a row that
 * belongs to another delivery by now is simply not found. The object is the row's own,
 * {delivery_id}/{story_id}.webm: the stored location is written by the client, so it only
 * decides whether there is audio and, when it names exactly this object, which letter case
 * the object was uploaded under (playbackObjectPath).
 */
async function playbackTarget(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serviceClient: ReturnType<typeof createClient<any>>,
  explainBackId: string,
  checkedDeliveryId: string,
): Promise<{ objectPath: string } | { status: number; error: string }> {
  const { data: eb, error: ebErr } = await serviceClient
    .from('story_explain_backs')
    .select('delivery_id, story_id, audio_storage_path, medium')
    .eq('id', explainBackId)
    .eq('delivery_id', checkedDeliveryId)
    .single();
  if (ebErr || !eb) {
    return { status: 404, error: 'Explain-back not found' };
  }
  if (eb.medium !== 'audio' || !eb.audio_storage_path) {
    return { status: 404, error: 'No audio for this explain-back' };
  }

  const rowDeliveryId = String(eb.delivery_id ?? '');
  const rowStoryId = String(eb.story_id ?? '');
  if (!UUID_RE.test(rowDeliveryId) || !UUID_RE.test(rowStoryId)) {
    return { status: 500, error: 'Invalid storage path' };
  }
  return { objectPath: playbackObjectPath(rowDeliveryId, rowStoryId, eb.audio_storage_path as string) };
}

interface Membership {
  isReceiver: boolean;
  isSender: boolean;
  /** The delivery's parent letter. */
  letterId: string;
}

/** Resolve the caller's membership in a delivery's parent letter. */
 
async function resolveMembership(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serviceClient: ReturnType<typeof createClient<any>>,
  deliveryId: string,
  userId: string,
): Promise<Membership | null> {
  const { data: deliveryRaw, error: dErr } = await serviceClient
    .from('letter_deliveries')
    .select('letter_id, receiver_profile_id')
    .eq('id', deliveryId)
    .single();
  if (dErr || !deliveryRaw) return null;
  const delivery = deliveryRaw as { letter_id: string; receiver_profile_id: string };

  const { data: letterRaw, error: lErr } = await serviceClient
    .from('clarity_letters')
    .select('sender_id')
    .eq('id', delivery.letter_id)
    .single();
  if (lErr || !letterRaw) return null;
  const letter = letterRaw as { sender_id: string };

  return {
    isReceiver: delivery.receiver_profile_id === userId,
    isSender: letter.sender_id === userId,
    letterId: delivery.letter_id,
  };
}

/**
 * Why this caller may not upload an explain-back for this story of this delivery, or null when they may:
 * the caller must be the delivery's receiver, and the story must be one of the letter's own
 * (letter_story_snapshots). A story lookup that fails refuses, like a story that is not there.
 */
async function uploadRefusal(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serviceClient: ReturnType<typeof createClient<any>>,
  deliveryId: string,
  storyId: string,
  userId: string,
): Promise<{ status: number; error: string } | null> {
  const membership = await resolveMembership(serviceClient, deliveryId, userId);
  if (!membership) return { status: 404, error: 'Delivery not found' };
  if (!membership.isReceiver) return { status: 403, error: 'Only the delivery receiver may upload an explain-back' };

  const { data: snapshots, error: snapshotErr } = await serviceClient
    .from('letter_story_snapshots')
    .select('story_id')
    .eq('letter_id', membership.letterId)
    .eq('story_id', storyId.toLowerCase()); // the spelling ownObjectPath names the object with
  if (snapshotErr) console.error('Explain-back upload: story lookup failed:', snapshotErr.message);
  if (snapshotErr || !snapshots || snapshots.length !== 1) return { status: 404, error: 'Story not found in this letter' };
  return null;
}

// ── Entry point ──────────────────────────────────────────────────────────────

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  const pre = preflight(req, corsHeaders);
  if (pre) return pre;

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY || !GCS_SERVICE_ACCOUNT_KEY) {
    console.error('Missing required environment variables');
    return json({ error: 'Service temporarily unavailable' }, 500, corsHeaders);
  }

  let serviceAccount: GcsServiceAccountKey;
  try {
    serviceAccount = JSON.parse(GCS_SERVICE_ACCOUNT_KEY);
    if (!serviceAccount.client_email || !serviceAccount.private_key) {
      throw new Error('Missing client_email or private_key');
    }
  } catch (err) {
    console.error('Invalid GCS_SERVICE_ACCOUNT_KEY:', err);
    return json({ error: 'Service temporarily unavailable' }, 500, corsHeaders);
  }

  // ── JWT validation ──────────────────────────────────────────────────────────
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return json({ error: 'Unauthorized' }, 401, corsHeaders);
  }
  const token = authHeader.replace('Bearer ', '');
  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user }, error: authError } = await anonClient.auth.getUser(token);
  if (authError || !user) {
    return json({ error: 'Unauthorized' }, 401, corsHeaders);
  }
  const userId = user.id;

  // ── Parse body ────────────────────────────────────────────────────────────
  let body: RequestBody;
  try {
    body = await req.json() as RequestBody;
  } catch {
    return json({ error: 'Invalid request body' }, 400, corsHeaders);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const serviceClient = createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  try {
    const privateKey = await importPrivateKey(serviceAccount.private_key);

    // ── UPLOAD ──────────────────────────────────────────────────────────────
    if (body.mode === 'upload') {
      const { deliveryId, storyId, contentType } = body;
      if (!deliveryId || !UUID_RE.test(deliveryId) || !storyId || !UUID_RE.test(storyId)) {
        return json({ error: 'Invalid deliveryId or storyId' }, 400, corsHeaders);
      }
      if (!contentType || !ALLOWED_MIME_TYPES.has(contentType)) {
        return json({ error: `contentType must be one of: ${[...ALLOWED_MIME_TYPES].join(', ')}` }, 400, corsHeaders);
      }

      const refusal = await uploadRefusal(serviceClient, deliveryId, storyId, userId);
      if (refusal) {
        return json({ error: refusal.error }, refusal.status, corsHeaders);
      }

      const objectPath = ownObjectPath(deliveryId, storyId);
      const signedUrl = await generateV4SignedUrl({
        method: 'PUT',
        bucket: GCS_BUCKET,
        objectPath,
        extensionHeaders: {
          'content-type': contentType,
          'host': 'storage.googleapis.com',
          'x-goog-content-length-range': CONTENT_LENGTH_RANGE,
        },
        serviceAccountEmail: serviceAccount.client_email,
        privateKey,
        expirationSeconds: SIGNED_URL_EXPIRY_SECONDS,
      });

      console.log('Explain-back upload URL signed', { userId, deliveryId, storyId });
      return json({
        signedUrl,
        storagePath: `gs://${GCS_BUCKET}/${objectPath}`,
        contentLengthRange: CONTENT_LENGTH_RANGE,
      }, 200, corsHeaders);
    }

    // ── PLAYBACK ────────────────────────────────────────────────────────────
    if (body.mode === 'playback') {
      const { explainBackId } = body;
      if (!explainBackId || !UUID_RE.test(explainBackId)) {
        return json({ error: 'Invalid explainBackId' }, 400, corsHeaders);
      }

      // Review #1: confirm membership BEFORE reading the audio storage path.
      // The service-role client bypasses RLS, so we resolve only the delivery_id
      // first, gate on participation, then read the path — the storage location
      // is never fetched for a non-participant, even defensively.
      const { data: ebRef, error: ebRefErr } = await serviceClient
        .from('story_explain_backs')
        .select('delivery_id')
        .eq('id', explainBackId)
        .single();
      if (ebRefErr || !ebRef) {
        return json({ error: 'Explain-back not found' }, 404, corsHeaders);
      }

      const membership = await resolveMembership(serviceClient, ebRef.delivery_id as string, userId);
      if (!membership || (!membership.isReceiver && !membership.isSender)) {
        return json({ error: 'Not a participant of this letter' }, 403, corsHeaders);
      }

      // The row's own object, read only now that the caller is known to be a participant.
      const target = await playbackTarget(serviceClient, explainBackId, ebRef.delivery_id as string);
      if ('error' in target) {
        return json({ error: target.error }, target.status, corsHeaders);
      }
      const objectPath = target.objectPath;

      const signedUrl = await generateV4SignedUrl({
        method: 'GET',
        bucket: GCS_BUCKET,
        objectPath,
        extensionHeaders: { 'host': 'storage.googleapis.com' },
        serviceAccountEmail: serviceAccount.client_email,
        privateKey,
        expirationSeconds: SIGNED_URL_EXPIRY_SECONDS,
      });

      console.log('Explain-back playback URL signed', { userId, explainBackId });
      return json({ signedUrl }, 200, corsHeaders);
    }

    return json({ error: 'Invalid mode' }, 400, corsHeaders);
  } catch (err) {
    console.error('Failed to sign explain-back URL:', err);
    return json({ error: 'Failed to generate signed URL' }, 500, corsHeaders);
  }
});
