/**
 * P1813: request handler for chat-media (photos in chat), separated from the Deno.serve wiring so every
 * gate can be exercised with fakes (handler.test.ts). index.ts owns env, clients and external calls.
 *
 * Modes (JSON body):
 *   upload  {conversationId, items:[{bytes, thumbBytes}], threadRootId?} → reserves the set in the database,
 *                                                                          then signs create-only PUTs
 *   commit  {conversationId, uploadIds, body?, threadRootId?, replyToId?, clientId}
 *                                                                        → reads the uploaded objects, checks they are
 *                                                                          JPEGs, strips metadata, writes the clean
 *                                                                          copies, posts the message AS the caller
 *   view    {messageId}                                                  → 120 s signed GETs for the message's photos
 *   sweep   (x-cron-secret only)                                         → stale uploads, then the purge queue
 *
 * Order of gates, every one fails closed: env → body parses → (sweep: secret) → Bearer JWT → ids/shape (400) →
 * the DATABASE says the caller may (403/422/429) → only then storage. A non-member never causes a read, a sign,
 * a write or a delete. Metadata (EXIF/GPS/XMP/comments) is stripped HERE, on the server, never trusted to the client.
 */
import { bearerUserId } from '../_shared/bearer.ts';
import { ERR } from './errors.ts';
import { commit } from './commit.ts';
import { isIntIn, isUuid, optionalUuid, pendingKey, secretMatches } from './input.ts';
import {
  MAX_ITEMS_PER_MESSAGE, MAX_PHOTO_BYTES, MAX_THUMB_BYTES, refusal, SWEEP_BATCH, UPLOAD_TTL_SECONDS, VIEW_TTL_SECONDS,
  type HandlerDeps, type Json, type SweepSummary,
} from './types.ts';

export { ERR };
export * from './types.ts';

export async function handleChatMedia(req: Request, deps: HandlerDeps): Promise<Response> {
  const { corsHeaders } = deps;
  const json: Json = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...corsHeaders } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (!deps.envReady) return json(500, { error: ERR.internal });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    body = parsed as Record<string, unknown>;
  } catch {
    return json(400, { error: ERR.invalidBody });
  }
  const mode = body.mode;

  // sweep: the cron secret, never a user JWT
  if (mode === 'sweep') {
    if (!secretMatches(req.headers.get('x-cron-secret'), deps.cronSecret)) return json(401, { error: ERR.unauthorized });
    try {
      return json(200, { ok: true, ...(await sweep(deps)) });
    } catch (err) {
      console.error('chat-media sweep failed', err instanceof Error ? err.message : 'unknown');
      return json(500, { error: ERR.internal });
    }
  }

  const userId = await bearerUserId(req, deps.getUserId);
  if (!userId) return json(401, { error: ERR.unauthorized });

  try {
    if (mode === 'upload') return await upload(body, userId, deps, json);
    if (mode === 'commit') return await commit(body, userId, deps, json);
    if (mode === 'view') return await view(body, userId, deps, json);
  } catch (err) {
    // Message only: never the request, a URL or image bytes.
    console.error('chat-media failed', mode, err instanceof Error ? err.message : 'unknown');
    return json(500, { error: ERR.internal });
  }
  return json(400, { error: ERR.invalidMode });
}

async function upload(body: Record<string, unknown>, userId: string, deps: HandlerDeps, json: Json) {
  const { conversationId, items } = body;
  if (!isUuid(conversationId) || optionalUuid(body.threadRootId) === undefined) return json(400, { error: ERR.invalidId });
  if (!Array.isArray(items) || items.length < 1) return json(400, { error: ERR.invalidItems });
  if (items.length > MAX_ITEMS_PER_MESSAGE) return json(400, { error: ERR.tooMany });
  const sizes: { bytes: number; thumbBytes: number }[] = [];
  for (const it of items) {
    const o = it as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || !isIntIn(o.bytes, 1, Number.MAX_SAFE_INTEGER) || !isIntIn(o.thumbBytes, 1, Number.MAX_SAFE_INTEGER)) {
      return json(400, { error: ERR.invalidItems });
    }
    if (o.bytes > MAX_PHOTO_BYTES || o.thumbBytes > MAX_THUMB_BYTES) return json(413, { error: ERR.tooLarge });
    sizes.push({ bytes: o.bytes, thumbBytes: o.thumbBytes });
  }

  // The database decides (membership, kind, daily limits) for the whole set BEFORE anything is signed: all or none,
  // so a refusal never leaves part of the set counted against the daily limit.
  const r = await deps.reserveUploads(userId, conversationId, sizes);
  if (r.kind !== 'ok') return refusal(r.kind, json);
  if (r.uploadIds.length !== sizes.length) throw new Error('chat_media_reserve_uploads returned the wrong number of ids');
  const reserved = sizes.map((s, i) => ({ uploadId: r.uploadIds[i].toLowerCase(), ...s }));

  const out = [];
  for (const r of reserved) {
    const photo = await deps.signPut(pendingKey(conversationId, userId, r.uploadId, false), r.bytes);
    const thumb = await deps.signPut(pendingKey(conversationId, userId, r.uploadId, true), r.thumbBytes);
    out.push({
      uploadId: r.uploadId,
      photo: { uploadUrl: photo.uploadUrl, uploadHeaders: photo.headers },
      thumb: { uploadUrl: thumb.uploadUrl, uploadHeaders: thumb.headers },
    });
  }
  return json(200, { items: out, expiresInSeconds: UPLOAD_TTL_SECONDS });
}

async function view(body: Record<string, unknown>, userId: string, deps: HandlerDeps, json: Json) {
  const { messageId } = body;
  if (!isUuid(messageId)) return json(400, { error: ERR.invalidId });
  const t = await deps.viewTargets(userId, messageId);
  if (t.kind === 'forbidden') return json(403, { error: ERR.notMember });
  const rows = [...t.rows].sort((a, b) => a.position - b.position);
  const items = [];
  for (const r of rows) {
    items.push({ id: r.media_id, thumbUrl: await deps.signGet(r.thumb_path), url: await deps.signGet(r.path) });
  }
  return json(200, { items, expiresInSeconds: VIEW_TTL_SECONDS });
}

/** The database queues stale uploads' objects for purge itself; then this drains the purge queue. */
export async function sweep(deps: HandlerDeps): Promise<SweepSummary> {
  const staleQueued = await deps.sweepStale(SWEEP_BATCH);

  let purged = 0;
  let purgeFailed = 0;
  const paths = await deps.purgeDue(SWEEP_BATCH);
  const done: string[] = [];
  for (const path of paths) {
    try {
      await deps.deleteObject(path);
      done.push(path);
    } catch (e) {
      console.error('chat-media purge delete failed', e instanceof Error ? e.message : 'unknown');
      purgeFailed++;
      await deps.purgeFailed(path);
    }
  }
  if (done.length) {
    await deps.purgeDone(done);
    purged = done.length;
  }
  return { staleQueued, purged, purgeFailed };
}
