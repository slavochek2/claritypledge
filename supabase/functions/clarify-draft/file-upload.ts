/**
 * P1632 spec section 5: POST multipart { file } with the owner's JWT. The file is read to text in memory and the text is returned; the client then calls
 * `clarify_start_file(name, text, truncated, total)` itself. Nothing is stored here and no text, name or byte is logged.
 *
 *   200 { name, text, truncated, total }            text and Markdown cost nothing; the others cost one extraction call
 *   411 BAD_REQUEST | 413 TOO_LARGE                  the declared length, before any byte is read; and a file over 8 MB
 *   415 UNSUPPORTED | 422 UNREADABLE                 not an accepted kind; nothing readable in it
 *   429 CAPPED                                       the owner's daily limit refused the reservation: no extraction was made
 *   429 READING_LIMITED | 502 READING_FAILED         the provider's cap; the reading service failed (as in the canvas upload)
 *   503 DISABLED | 503 UNAVAILABLE | 409 TERMS_NOT_ACCEPTED | 401 | 400
 *
 * Gate order: method, env, auth, enabled, terms (P1544), declared length, form, then the kind and size of the file; only an extraction kind reserves.
 * Every way out after a reservation settles it: at the extraction's reported cost, at 0 when the provider refused it up front, at the full reservation when
 * its usage is unknown (a network error, a 5xx, a throw). A settle that itself fails is logged by its code and the row stays reserved, which counts in full.
 */

import { TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS } from '../_shared/terms-gate.ts';
import { authUserOrResponse, gateRequest } from '../_shared/user-call-gates.ts';
import { uploadLengthRefusal } from '../_shared/canvas-material.ts';
import { CLARIFY_EXTRACT_MAX_USD, readClarifyFile, type FileRead, type UploadedFile } from './clarify-file-read.ts';
import { json, type ClarifyDeps } from './handler-common.ts';

/** One extraction may take this long, under the edge function's 150 s wall clock. */
export const EXTRACT_TIMEOUT_MS = 100_000;

type Held = { id: string | null; blocked: 'cap' | 'unavailable' | null };

/** Reserve, make the call under its own deadline, never throw. */
async function reservedExtract(d: ClarifyDeps, userId: string, held: Held, request: Record<string, unknown>): Promise<{ response: unknown | null; status: number }> {
  const refused = { response: null, status: 400 }; // costs nothing: nothing was sent
  if (!d.extract) { held.blocked = 'unavailable'; return refused; }
  try {
    const { data, error } = await d.rpc('_clarify_file_reserve', { p_owner: userId, p_usd: null });
    if (error || (data !== null && typeof data !== 'string')) { console.error('clarify-draft: file reserve failed', { code: error?.code }); held.blocked = 'unavailable'; return refused; }
    if (data === null) { held.blocked = 'cap'; return refused; }
    held.id = data;
  } catch (e) {
    console.error('clarify-draft: file reserve threw', { error: (e as Error).name });
    held.blocked = 'unavailable';
    return refused;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXTRACT_TIMEOUT_MS);
  try {
    return await d.extract(request, controller.signal);
  } catch (e) {
    console.error('clarify-draft: file extraction threw', { error: (e as Error).name });
    return { response: null, status: 0 }; // may have been sent: charged in full
  } finally {
    clearTimeout(timer);
  }
}

async function settle(d: ClarifyDeps, userId: string, id: string | null, usd: number): Promise<void> {
  if (!id) return;
  try {
    const { error } = await d.rpc('_clarify_file_settle', { p_owner: userId, p_reservation: id, p_usd: usd });
    if (error) console.error('clarify-draft: file settle failed', { code: error.code });
  } catch (e) {
    console.error('clarify-draft: file settle threw', { error: (e as Error).name });
  }
}

/** Read the file; whatever happens, a reservation made is settled. */
async function readAndSettle(d: ClarifyDeps, userId: string, file: UploadedFile): Promise<{ read: FileRead; held: Held }> {
  const held: Held = { id: null, blocked: null };
  let read: FileRead;
  try {
    read = await readClarifyFile(file, (request) => reservedExtract(d, userId, held, request));
  } catch (e) {
    console.error('clarify-draft: file read threw', { error: (e as Error).name });
    read = { ok: false, code: 'extract_failed', usd: CLARIFY_EXTRACT_MAX_USD };
  }
  await settle(d, userId, held.id, read.usd);
  return { read, held };
}

const REFUSALS: Record<string, [string, string, number]> = {
  unsupported: ['That file type is not supported', 'UNSUPPORTED', 415],
  too_large: ['File too large', 'TOO_LARGE', 413],
  unreadable: ['Nothing readable in that file', 'UNREADABLE', 422],
  capped: ['I could not read that file', 'READING_LIMITED', 429],
  extract_failed: ['I could not read that file', 'READING_FAILED', 502],
};

function answer(d: ClarifyDeps, read: FileRead, held: Held): Response {
  if (held.blocked === 'cap') return json({ error: 'Daily limit reached', code: 'CAPPED' }, 429, d.cors);
  if (held.blocked === 'unavailable') return json({ error: 'Service temporarily unavailable', code: 'UNAVAILABLE' }, 503, d.cors);
  if (read.ok) return json({ name: read.name, text: read.text, truncated: read.truncated, total: read.total }, 200, d.cors);
  const [error, code, status] = REFUSALS[read.code] ?? ['I could not read that file', 'READING_FAILED', 502];
  return json({ error, code }, status, d.cors);
}

export const isMultipart = (req: Request): boolean => (req.headers.get('content-type') ?? '').toLowerCase().startsWith('multipart/form-data');

export async function handleClarifyFile(req: Request, d: ClarifyDeps): Promise<Response> {
  const gate = gateRequest(req, d);
  if (gate) return gate;
  const auth = await authUserOrResponse(req, d);
  if (auth instanceof Response) return auth;
  if (!d.enabled) return json({ error: 'Drafting is not available yet', code: 'DISABLED' }, 503, d.cors);
  // P1544: no reservation and no extraction for a caller who has not accepted the current terms.
  if (!(await d.hasTerms(auth.userId))) return json(TERMS_NOT_ACCEPTED_BODY, TERMS_NOT_ACCEPTED_STATUS, d.cors);
  const length = uploadLengthRefusal(req.headers.get('content-length'));
  if (length === 'missing') return json({ error: 'Content-Length required', code: 'BAD_REQUEST' }, 411, d.cors);
  if (length === 'too_large') return json({ error: 'File too large', code: 'TOO_LARGE' }, 413, d.cors);
  let file: FormDataEntryValue | null;
  try { file = (await req.formData()).get('file'); } catch { return json({ error: 'Invalid request body', code: 'BAD_REQUEST' }, 400, d.cors); }
  // a form entry is a string or a file: anything that is not a string is the upload (no `instanceof File`: a test runtime has its own File class)
  if (file === null || typeof file === 'string') return json({ error: 'file is required', code: 'BAD_REQUEST' }, 400, d.cors);
  const { read, held } = await readAndSettle(d, auth.userId, { name: file.name, type: file.type, size: file.size, bytes: async () => new Uint8Array(await file.arrayBuffer()) });
  return answer(d, read, held);
}
