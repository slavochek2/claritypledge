/**
 * @file transcribe-live-piece.ts
 * @description P1861: the run fields a live piece carries to transcribe-slice, and the deploy-order safety around them.
 * Split out of transcribe-service.ts (size limit).
 *
 * A piece says which recorder start it belongs to (`runId`), where its audio ends (`endMs`, counted from samples),
 * whether it is the run's last piece (`last`), whether the run had already stopped when it was sent (`closing`) and how
 * long it waited to be sent (`ageMs`, so a queued piece is not taken for something said later).
 * The server answers "did every piece of this microphone arrive?" from them.
 *
 * Deploy order: this client may reach a server that does not know the fields yet. That server answers 400
 * "Unrecognised field", and the client then resends the slice once without them, remembers it for the life of the
 * page, and sends the old shape from then on. The place (P1908) is newer, so it is the first field to go. The end marker has no audio, so against an old server it is not sent.
 */
import { supabase } from '@/lib/supabase';
import { withDeadline } from '@/lib/with-deadline';
import { SliceRefusedError, settleSliceResponse } from './transcribe-slice-destination';

/** P1236 Decision 2: the live transcription ingest. Not the GCS signed-URL route. */
const TRANSCRIBE_SLICE_EDGE_FUNCTION = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/transcribe-slice`;

/**
 * Every slice upload is deadlined. `createSerialSender` chains sends one at a time and bounds its queue, so a send
 * that NEVER SETTLES is fatal rather than slow: the chain never advances and every later slice is dropped, while the
 * room says "Listening" and stores nothing. Two awaits can hang and both are covered: `supabase.auth.getSession()`
 * (a network token refresh on a stalled radio) and `fetch` without a signal. A deadline that fires is a normal
 * outcome: the slice is dropped (never retried), the chain advances, and the NEXT slice is sent.
 */
export const SLICE_REQUEST_TIMEOUT_MS = 15_000;

/** Chunked because String.fromCharCode(...bytes) on a ~160 KB slice exceeds the argument limit and throws. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** The server refuses a longer wait (validate.ts MAX_AGE_MS). */
const MAX_AGE_MS = 150_000;
const waited = (ms: number) => Math.min(MAX_AGE_MS, Math.max(0, Math.round(ms)));

/** One signal that fires on either. By hand: AbortSignal.any is missing on iPhones before iOS 17.4, where it would fail every piece. */
function withCancel(deadline: AbortSignal, cancel: AbortSignal | undefined): AbortSignal {
  if (!cancel) return deadline;
  const both = new AbortController();
  for (const signal of [deadline, cancel]) {
    if (signal.aborted) both.abort(signal.reason);
    else signal.addEventListener('abort', () => both.abort(signal.reason), { once: true, signal: both.signal });
  }
  return both.signal;
}

export async function postSlicePayload(body: Record<string, unknown>, cancel?: AbortSignal): Promise<unknown> {
  cancel?.throwIfAborted();
  const started = Date.now();
  const { data: { session } } = await withDeadline(supabase.auth.getSession(), SLICE_REQUEST_TIMEOUT_MS, 'auth.getSession');
  const token = session?.access_token;
  if (!token) throw new Error('Not signed in');
  cancel?.throwIfAborted();   // signed out while the token was being read

  // reading the token can take as long as the request itself: that is part of the piece's wait
  const sent = typeof body.ageMs === 'number' ? { ...body, ageMs: waited(body.ageMs + Date.now() - started) } : body;
  const response = await fetch(TRANSCRIBE_SLICE_EDGE_FUNCTION, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(sent),
    // The signal covers connect + response headers; settleSliceResponse also covers a body that streams forever.
    signal: withCancel(AbortSignal.timeout(SLICE_REQUEST_TIMEOUT_MS), cancel),
  });
  return settleSliceResponse(response, SLICE_REQUEST_TIMEOUT_MS);
}

export interface LivePiece {
  runId: string;
  endMs: number;
  last: boolean;
  closing: boolean;
  /** Date.now() when the piece was cut. What is sent is how long it then waited, never the time itself. */
  cutAt: number;
  /** P1908: the call's room the whole piece was recorded in, when it was one. */
  place?: string | null;
}

/** P1908: the server knows the run fields but not the place. */
let serverHasNoPlace = false;

/** The server rejected the run fields as unknown: it has not been deployed with them yet. */
let serverIsOld = false;

/** Test seam: forget that the server was found old. */
export function resetLivePieceServerForTests(): void {
  serverIsOld = false;
  serverHasNoPlace = false;
}

/** The request fields for a piece. `last` and `closing` are sent only when true. */
export function pieceFields(piece: LivePiece): Record<string, unknown> {
  return {
    runId: piece.runId,
    endMs: piece.endMs,
    ...(piece.last ? { last: true } : {}),
    ...(piece.closing ? { closing: true } : {}),
    ...(piece.place && !serverHasNoPlace ? { place: piece.place } : {}),
    ageMs: waited(Date.now() - piece.cutAt),
  };
}

function isUnrecognisedField(err: unknown): boolean {
  return err instanceof SliceRefusedError && err.status === 400 && err.message.includes('Unrecognised field');
}

/** Posts a slice body, with the run fields when a piece is given and the server knows them. */
export async function postLiveSlice(
  post: (body: Record<string, unknown>) => Promise<unknown>,
  base: Record<string, unknown>,
  piece: LivePiece | undefined,
): Promise<unknown> {
  if (!piece || serverIsOld) return post(base);
  try {
    return await post({ ...base, ...pieceFields(piece) });
  } catch (err) {
    if (!isUnrecognisedField(err)) throw err;
    if (piece.place && !serverHasNoPlace) {
      serverHasNoPlace = true;
      return postLiveSlice(post, base, piece);
    }
    serverIsOld = true;
    return post(base);
  }
}

/** Posts the end marker (no audio). A no-op once the server is known to be old. */
export async function postRunEnd(
  post: (body: Record<string, unknown>) => Promise<unknown>,
  roomId: string,
  sequence: number,
  run: { runId: string; endMs: number; cutAt: number },
): Promise<void> {
  if (serverIsOld) return;
  try {
    await post({ roomId, sequence, ...pieceFields({ ...run, last: true, closing: true }) });
  } catch (err) {
    if (!isUnrecognisedField(err)) throw err;
    serverIsOld = true;
  }
}
