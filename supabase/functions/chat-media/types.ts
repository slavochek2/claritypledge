/** P1813: chat-media's limits, result shapes and the dependencies the handler is given (index.ts supplies real ones). */
import { ERR } from './errors.ts';

export const MAX_ITEMS_PER_MESSAGE = 10;
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
export const MAX_THUMB_BYTES = 300 * 1024;
export const VIEW_TTL_SECONDS = 120;
export const UPLOAD_TTL_SECONDS = 300;
export const MAX_BODY_CHARS = 4000;
export const SWEEP_BATCH = 100;

export type Refusal = 'forbidden' | 'unsupported' | 'rate' | 'expired';
export type ReserveResult = { kind: 'ok'; uploadIds: string[] } | { kind: Refusal };
export type ReserveItem = { bytes: number; thumbBytes: number };
export type PendingRow = { upload_id: string; committed: boolean; bytes: number; thumb_bytes: number };
export type PendingResult = { kind: 'ok'; rows: PendingRow[] } | { kind: 'forbidden' } | { kind: 'expired' };
export type ReadResult = { kind: 'ok'; bytes: Uint8Array } | { kind: 'missing' } | { kind: 'tooLarge' };
export type CommitItem = { id: string; width: number; height: number; bytes: number; thumb_bytes: number };
export type CommitResult = { kind: 'ok'; message: Record<string, unknown> } | { kind: Refusal };
export type ViewTarget = { media_id: string; path: string; thumb_path: string; position: number };
export type ViewResult = { kind: 'ok'; rows: ViewTarget[] } | { kind: 'forbidden' };
export type SweepSummary = { staleQueued: number; purged: number; purgeFailed: number };

export interface HandlerDeps {
  corsHeaders: Record<string, string>;
  envReady: boolean;
  /** Empty means "sweep disabled". */
  cronSecret: string;
  getUserId: (token: string) => Promise<string | null>;
  /** chat_media_reserve_uploads: membership + daily limits for the whole set in one call, all or none; ids in input order. */
  reserveUploads: (userId: string, conversationId: string, items: ReserveItem[]) => Promise<ReserveResult>;
  signPut: (objectKey: string, declaredBytes: number) => Promise<{ uploadUrl: string; headers: Record<string, string> }>;
  /** chat_media_pending: only the caller's own rows for this conversation. */
  pending: (userId: string, conversationId: string, uploadIds: string[]) => Promise<PendingResult>;
  /** Whole object, never more than maxBytes. */
  readObject: (objectKey: string, maxBytes: number) => Promise<ReadResult>;
  writeObject: (objectKey: string, bytes: Uint8Array) => Promise<void>;
  deleteObject: (objectKey: string) => Promise<unknown>;
  commitMedia: (input: {
    userId: string; conversationId: string; body: string | null; items: CommitItem[];
    threadRootId: string | null; replyToId: string | null; clientId: string;
  }) => Promise<CommitResult>;
  viewTargets: (userId: string, messageId: string) => Promise<ViewResult>;
  signGet: (objectKey: string) => Promise<string>;
  // sweep
  sweepStale: (limit: number) => Promise<number>;
  purgeDue: (limit: number) => Promise<string[]>;
  purgeDone: (paths: string[]) => Promise<void>;
  purgeFailed: (path: string) => Promise<void>;
}

export type Json = (status: number, body: unknown) => Response;

export function refusal(kind: Refusal, json: Json): Response {
  if (kind === 'forbidden') return json(403, { error: ERR.notMember });
  if (kind === 'unsupported') return json(422, { error: ERR.unsupported });
  if (kind === 'expired') return json(410, { error: ERR.uploadExpired });
  return json(429, { error: ERR.dailyLimit });
}
