import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import {
  createGcsSigner, deleteObject, downloadObjectCapped, jpegPutHeaders, signUrl, uploadObject, urlSignerFor,
} from './gcs.ts';
import {
  handleChatMedia, MAX_PHOTO_BYTES, UPLOAD_TTL_SECONDS, VIEW_TTL_SECONDS,
  type CommitResult, type PendingResult, type PendingRow, type ReadResult, type ReserveResult,
  type ViewResult, type ViewTarget,
} from './handler.ts';

// ── Entry point ──────────────────────────────────────────────────────────────
// P1813: photos in chat. Everything testable lives in handler.ts / jpeg.ts / gcs.ts; this file is env,
// clients and the external calls (Postgres RPCs, GCS).
//
// Who can do what is decided by the DATABASE, through service-role-only functions that take the caller's
// id (chat_media_reserve_uploads, chat_media_pending, chat_commit_media, chat_media_view_targets).
//
// Secrets:
//   GCS_CHAT_MEDIA_SERVICE_ACCOUNT_KEY  the media bucket's OWN signing service account: signs the URLs and
//                              authorises the server-side reads, writes and deletes. Objectuser on this bucket only.
//   CHAT_MEDIA_CRON_SECRET     the x-cron-secret the pg_cron tick sends for mode `sweep`. Its own name on purpose:
//                              a leak of the project-wide CRON_SECRET would open every other function's sweep.
//   GCS_CHAT_MEDIA_BUCKET      optional, default claritypledge-chat-media (a PRIVATE bucket).
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY  provided by the platform.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GCS_SERVICE_ACCOUNT_KEY = Deno.env.get('GCS_CHAT_MEDIA_SERVICE_ACCOUNT_KEY') ?? '';
const CRON_SECRET = Deno.env.get('CHAT_MEDIA_CRON_SECRET') ?? '';
const GCS_BUCKET = Deno.env.get('GCS_CHAT_MEDIA_BUCKET') ?? 'claritypledge-chat-media';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const service = createClient<any>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

let signerPromise: ReturnType<typeof createGcsSigner> | null = null;
const signer = () => (signerPromise ??= createGcsSigner(JSON.parse(GCS_SERVICE_ACCOUNT_KEY), GCS_BUCKET));
const urlSigner = () => signer().then((s) => urlSignerFor(s));

type RpcError = { code?: string; message?: string } | null;

async function rpc<T>(name: string, args: Record<string, unknown>, tolerate: string[] = []): Promise<{ data: T | null; code: string | null }> {
  const { data, error } = (await service.rpc(name, args)) as { data: T | null; error: RpcError };
  if (error) {
    if (error.code && tolerate.includes(error.code)) return { data: null, code: error.code };
    throw new Error(`${name} failed: ${error.code ?? ''} ${error.message ?? ''}`.trim());
  }
  return { data, code: null };
}

const refusalOf = (code: string | null) =>
  code === '42501' ? ({ kind: 'forbidden' } as const)
    : code === '22023' ? ({ kind: 'unsupported' } as const)
    : code === '54000' ? ({ kind: 'rate' } as const)
    : null;

Deno.serve((req: Request) =>
  handleChatMedia(req, {
    corsHeaders: buildCorsHeaders(req),
    envReady: !!(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && GCS_SERVICE_ACCOUNT_KEY && CRON_SECRET),
    cronSecret: CRON_SECRET,

    getUserId: async (token) => {
      const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { data: { user }, error } = await anonClient.auth.getUser(token);
      return error || !user ? null : user.id;
    },

    reserveUploads: async (userId, conversationId, items): Promise<ReserveResult> => {
      const { data, code } = await rpc<string[]>('chat_media_reserve_uploads', {
        p_uid: userId, p_conversation: conversationId,
        p_items: items.map((i) => ({ bytes: i.bytes, thumb_bytes: i.thumbBytes })),
      }, ['42501', '22023', '54000']);
      const refused = refusalOf(code);
      if (refused) return refused;
      if (!Array.isArray(data) || data.length === 0) return { kind: 'forbidden' };
      return { kind: 'ok', uploadIds: data };
    },

    signPut: async (objectKey, declaredBytes) => {
      const headers = jpegPutHeaders(declaredBytes);
      const uploadUrl = await signUrl(await signer(), {
        method: 'PUT', objectPath: objectKey, extensionHeaders: headers, expiresSeconds: UPLOAD_TTL_SECONDS,
      });
      return { uploadUrl, headers };
    },

    pending: async (userId, conversationId, uploadIds): Promise<PendingResult> => {
      const { data, code } = await rpc<PendingRow[]>('chat_media_pending', {
        p_uid: userId, p_conversation: conversationId, p_upload_ids: uploadIds,
      }, ['42501', 'P0002']);
      if (code === '42501') return { kind: 'forbidden' };
      if (code === 'P0002') return { kind: 'expired' };
      return { kind: 'ok', rows: data ?? [] };
    },

    readObject: async (objectKey, maxBytes): Promise<ReadResult> => {
      try {
        const bytes = await downloadObjectCapped(await urlSigner(), objectKey, Math.min(maxBytes, MAX_PHOTO_BYTES));
        return bytes ? { kind: 'ok', bytes } : { kind: 'missing' };
      } catch (e) {
        if (e instanceof Error && /larger than/.test(e.message)) return { kind: 'tooLarge' };
        throw e;
      }
    },
    writeObject: async (objectKey, bytes) => uploadObject(await signer(), objectKey, bytes),
    deleteObject: async (objectKey) => deleteObject(await urlSigner(), objectKey),

    commitMedia: async (input): Promise<CommitResult> => {
      const { data, code } = await rpc<Record<string, unknown>>('chat_commit_media', {
        p_uid: input.userId,
        p_conversation: input.conversationId,
        p_body: input.body,
        p_items: input.items,
        p_thread_root: input.threadRootId,
        p_reply_to: input.replyToId,
        p_client_id: input.clientId,
      }, ['42501', '22023', '54000', 'P0002']);
      if (code === 'P0002') return { kind: 'expired' };
      const refused = refusalOf(code);
      if (refused) return refused;
      if (!data) return { kind: 'forbidden' };
      return { kind: 'ok', message: data };
    },

    viewTargets: async (userId, messageId): Promise<ViewResult> => {
      const { data, code } = await rpc<ViewTarget[]>('chat_media_view_targets', { p_uid: userId, p_message: messageId }, ['42501']);
      if (code === '42501') return { kind: 'forbidden' };
      return { kind: 'ok', rows: data ?? [] };
    },
    signGet: async (objectKey) => signUrl(await signer(), { method: 'GET', objectPath: objectKey, expiresSeconds: VIEW_TTL_SECONDS }),

    sweepStale: async (limit) => (await rpc<number>('chat_media_sweep_stale', { p_limit: limit })).data ?? 0,
    purgeDue: async (limit) => (await rpc<string[]>('chat_media_purge_due', { p_limit: limit })).data ?? [],
    purgeDone: async (paths) => {
      const { error } = await service.from('chat_media_purge').delete().in('path', paths);
      if (error) throw new Error(`purge queue delete failed: ${error.message}`);
    },
    purgeFailed: async (path) => { await rpc('chat_media_purge_failed', { p_path: path }); },
  })
);
