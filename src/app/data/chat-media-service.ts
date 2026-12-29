/**
 * P1813: photo attachments — the client half of the chat-media edge function.
 *
 * sendPhotos = upload (signed create-only PUTs, one pair per photo) → PUT every blob → commit. The message exists only
 * after every PUT succeeded; the server re-reads the stored files, strips metadata and records the message AS the caller.
 * The client never names a path or an author. Viewing is a short-lived signed URL pair per message (`getMessageMediaUrls`),
 * cached until shortly before it expires.
 */

import { t } from '@lingui/core/macro';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { supabase } from '@/lib/supabase';
import { mapMessageRow, type ChatMessage, type ChatMessageRow } from './chat-mappers';
import { DAILY_LIMIT_MESSAGE, MAX_ITEMS_PER_MESSAGE, SEND_FAILED_MESSAGE, TOO_LARGE_MESSAGE } from './chat-media-limits';
import { MediaError, type PhotoReceipt } from './chat-media-error';
import type { PreparedPhoto } from './chat-photo-prepare';

export * from './chat-media-limits';
export * from './chat-media-error';
export * from './chat-photo-prepare';

export type PhotoUploadState = 'uploading' | 'done' | 'failed';

export interface SendPhotosOptions {
  body?: string | null;
  threadRootId?: string;
  replyToId?: string;
  /** Stable across attempts of one send: a replayed commit returns the first message instead of a second. */
  clientId?: string;
  onProgress?: (index: number, state: PhotoUploadState) => void;
  /** The receipt from a previous attempt's MediaError: skip the uploads and re-commit them. */
  resume?: PhotoReceipt;
}

/** supabase-js hands a non-2xx back as an error whose `context` is the Response. */
async function mediaError(error: { message: string; context?: unknown }, receipt?: PhotoReceipt): Promise<MediaError> {
  const res = error.context instanceof Response ? error.context : null;
  const status = res?.status ?? null;
  if (status === 429) return new MediaError('daily_limit', status, DAILY_LIMIT_MESSAGE);
  if (status === 403) return new MediaError('not_member', status, t`You cannot send photos to this chat.`);
  if (status === 413) return new MediaError('too_large', status, TOO_LARGE_MESSAGE);
  return new MediaError('failed', status, SEND_FAILED_MESSAGE, receipt);
}

interface Grant {
  uploadId: string;
  photo: { uploadUrl: string; uploadHeaders: Record<string, string> };
  thumb: { uploadUrl: string; uploadHeaders: Record<string, string> };
}

async function put(target: Grant['photo'], blob: Blob): Promise<void> {
  // The signature commits to these exact headers; sending others (or none) is a 403 from storage.
  const res = await fetch(target.uploadUrl, { method: 'PUT', headers: target.uploadHeaders, body: blob });
  // The storage status is not the chat service's: a lapsed signature (403) is cured by fresh uploads, so it is not a final refusal.
  if (!res.ok) throw new MediaError('failed', null, SEND_FAILED_MESSAGE);
}

/** Step one: reserves the uploads and PUTs every blob. Resolves only when all of them are stored. */
async function uploadAll(
  conversationId: string, items: PreparedPhoto[], opts: SendPhotosOptions,
): Promise<PhotoReceipt> {
  const { data, error } = await supabase.functions.invoke('chat-media', {
    body: {
      mode: 'upload',
      conversationId,
      items: items.map((i) => ({ bytes: i.photo.size, thumbBytes: i.thumb.size })),
      ...(opts.threadRootId ? { threadRootId: opts.threadRootId } : {}),
    },
  });
  const grants = (data as { items?: Grant[] } | null)?.items;
  if (error || !grants || grants.length !== items.length) throw await mediaError(error ?? { message: 'no upload grant' });

  const results = await Promise.allSettled(
    items.map(async (item, index) => {
      opts.onProgress?.(index, 'uploading');
      try {
        const grant = grants[index];
        if (!grant) throw new MediaError('failed', null, SEND_FAILED_MESSAGE);
        await put(grant.photo, item.photo);
        await put(grant.thumb, item.thumb);
        opts.onProgress?.(index, 'done');
      } catch (e) {
        opts.onProgress?.(index, 'failed');
        throw e;
      }
    }),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason instanceof MediaError ? failed.reason : new MediaError('failed', null, SEND_FAILED_MESSAGE);
  return { conversationId, uploadIds: grants.map((g) => g.uploadId) };
}

/** Statuses after which the same stored photos cannot succeed, so a receipt would only invite a pointless retry. */
const FINAL_STATUSES = new Set([400, 403, 404, 413, 422, 429]);

/** Whether Retry may be offered after this failure: not for a final refusal (400, 422... even when its reason reads 'failed'). */
export function isRetryableFailure(failure: MediaError | null): boolean {
  return !failure || (failure.reason === 'failed' && !FINAL_STATUSES.has(failure.status ?? 0));
}

/**
 * Sends photos (with an optional caption) as one message. Never posts a message unless every upload succeeded.
 * A failure after the uploads carries a `receipt`; pass it back as `resume` on Retry.
 */
export async function sendPhotos(conversationId: string, items: PreparedPhoto[], opts: SendPhotosOptions = {}): Promise<ChatMessage> {
  if (items.length === 0 || items.length > MAX_ITEMS_PER_MESSAGE) throw new MediaError('failed', null, SEND_FAILED_MESSAGE);
  const resume = opts.resume?.conversationId === conversationId && opts.resume.uploadIds.length === items.length ? opts.resume : null;
  const receipt = resume ?? (await uploadAll(conversationId, items, opts));
  try {
    const { data, error } = await supabase.functions.invoke('chat-media', {
      body: {
        mode: 'commit',
        conversationId,
        uploadIds: receipt.uploadIds,
        body: opts.body ?? null,
        clientId: opts.clientId ?? crypto.randomUUID(),
        ...(opts.threadRootId ? { threadRootId: opts.threadRootId } : {}),
        ...(opts.replyToId ? { replyToId: opts.replyToId } : {}),
      },
    });
    const message = (data as { message?: ChatMessageRow } | null)?.message;
    if (error || !message) {
      const failure = await mediaError(error ?? { message: 'no message returned' }, receipt);
      // 410: the stored uploads are past their commit window. Retrying stays possible, but only with fresh uploads,
      // so the receipt is dropped; keeping it would answer every Retry with the same 410.
      if (failure.status === 410) throw new MediaError('failed', 410, SEND_FAILED_MESSAGE);
      throw FINAL_STATUSES.has(failure.status ?? 0) ? new MediaError(failure.reason, failure.status, failure.message) : failure;
    }
    return mapMessageRow(message);
  } finally {
    // A lost commit answer may still have posted the message, so the cached lists are cleared whatever the outcome.
    clearListReturnCache();
  }
}

export interface MessageMediaUrl {
  id: string;
  thumbUrl: string;
  url: string;
}

interface CachedUrls {
  items: MessageMediaUrl[];
  expiresAt: number;
}

const urlCache = new Map<string, CachedUrls>();
const inFlight = new Map<string, Promise<{ items: MessageMediaUrl[] }>>();
/** A cached pair is dropped this long before the server's own expiry. */
const EXPIRY_MARGIN_MS = 15_000;

// The server decides per reader (membership, blocks, removals), so links are only ever reused by the person they were
// signed for. When the signed-in person changes (sign-out, another account on this tab), every cached link is dropped
// and an answer still in flight for the previous person is not stored (the generation it was asked under has passed).
let cacheOwner: string | null | undefined;
let generation = 0;
supabase.auth?.onAuthStateChange?.((_event, session) => {
  const uid = session?.user?.id ?? null;
  if (uid === cacheOwner) return;
  cacheOwner = uid;
  generation += 1;
  urlCache.clear();
  inFlight.clear();
});

/** Forgets a message's cached URLs (the viewer calls this when an image failed to load because its URL expired). */
export function forgetMessageMediaUrls(messageId: string): void {
  urlCache.delete(messageId);
}

async function fetchUrls(messageId: string): Promise<{ items: MessageMediaUrl[] }> {
  const asked = generation;
  const { data, error } = await supabase.functions.invoke('chat-media', { body: { mode: 'view', messageId } });
  if (error) {
    const res = (error as { context?: unknown }).context;
    if (res instanceof Response && res.status === 410) return { items: [] };
    throw await mediaError(error);
  }
  const body = data as { items?: MessageMediaUrl[]; expiresInSeconds?: number } | null;
  const items = Array.isArray(body?.items) ? body.items : [];
  if (items.length > 0) {
    const ttl = (typeof body?.expiresInSeconds === 'number' ? body.expiresInSeconds : 0) * 1000 - EXPIRY_MARGIN_MS;
    if (ttl > 0 && asked === generation) urlCache.set(messageId, { items, expiresAt: Date.now() + ttl });
  }
  return { items };
}

/** Signed URLs (thumbnail and full image) for the photos of a message, each a few minutes valid. Items the server no longer holds are absent. */
export function getMessageMediaUrls(messageId: string): Promise<{ items: MessageMediaUrl[] }> {
  const hit = urlCache.get(messageId);
  if (hit && hit.expiresAt > Date.now()) return Promise.resolve({ items: hit.items });
  const pending = inFlight.get(messageId);
  if (pending) return pending;
  const request = fetchUrls(messageId).finally(() => {
    if (inFlight.get(messageId) === request) inFlight.delete(messageId);
  });
  inFlight.set(messageId, request);
  return request;
}
