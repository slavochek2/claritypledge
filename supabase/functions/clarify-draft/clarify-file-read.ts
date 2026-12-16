/**
 * P1632 spec section 5: an uploaded file's bytes become text, in memory. Nothing here stores anything and no byte leaves this function except to the
 * one extraction call (PDF, image, Word, PowerPoint), exactly as in canvas uploads.
 *
 * Reuse of the canvas upload reader (_shared/canvas-handlers.ts `readUploadText`): that function is bound to a canvas run (it fails a claimed run, keeps
 * material of that run, settles that run's spend), so it cannot be called. What it is made of is pure and is reused here unchanged: the upload class
 * (`classifyUpload`), the label (`cleanLabel`), the caps (`MAX_UPLOAD_BYTES`, `MAX_STORED_TEXT_CHARS`), and the extraction request and reply parser
 * (`buildExtractRequest`, `extractedText`). Only its order of steps is copied.
 *
 * The result is exactly the arguments of `clarify_start_file(p_name, p_text, p_truncated, p_total)`: the START of the text is kept and the END is cut at
 * 200,000 characters (today's canvas code cuts there silently; here `truncated` and `total` say so). The server then splits the text into numbered lines
 * and chooses the ones that fit the model (_clarify_begin_file); that second cut and "read N of M" come from the server's begin result (`file_cut`).
 *
 * NOT wired to any endpoint. A PDF costs an extraction call and Clarify has no function that reserves and settles that spend (the canvas's
 * `_canvas_draft_add_material` path is the canvas's own); until one exists the caller of this must be a text-only path or a reserved one.
 */

import { costUsd, type GeminiUsage } from '../_shared/mirror-agent.ts';
import { buildExtractRequest, extractedText } from '../_shared/canvas-model.ts';
import { MAX_STORED_TEXT_CHARS, MAX_UPLOAD_BYTES, classifyUpload, cleanLabel } from '../_shared/canvas-material.ts';

/** The same figure as canvas-handlers.ts EXTRACT_MAX_USD (a test pins them equal): what an extraction is charged when its usage is unknown. */
export const CLARIFY_EXTRACT_MAX_USD = 0.35;

export interface UploadedFile { name: string; type: string; size: number; bytes(): Promise<Uint8Array> }
export type Extractor = (request: Record<string, unknown>) => Promise<{ response: unknown | null; status: number }>;

export type FileRead =
  | { ok: true; name: string; text: string; truncated: boolean; total: number; usd: number }
  | { ok: false; code: 'unsupported' | 'too_large' | 'unreadable' | 'capped' | 'extract_failed'; usd: number };

const toBase64 = (bytes: Uint8Array): string => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** What an extraction call is charged: the reported usage, else its reservation; a request refused before generating costs nothing. */
export function extractionUsd(response: unknown, status: number): number {
  if (response) return costUsd((response as { usageMetadata?: GeminiUsage }).usageMetadata) ?? CLARIFY_EXTRACT_MAX_USD;
  return status >= 400 && status < 500 ? 0 : CLARIFY_EXTRACT_MAX_USD;
}

/** The start kept, the end cut: what `clarify_start_file` takes. NULs are dropped; the total is the size before the cut. */
export function keepStart(raw: string): { text: string; truncated: boolean; total: number } {
  // eslint-disable-next-line no-control-regex
  const all = raw.replace(/\u0000/g, '').trim();
  const chars = Array.from(all);
  return chars.length > MAX_STORED_TEXT_CHARS
    ? { text: chars.slice(0, MAX_STORED_TEXT_CHARS).join(''), truncated: true, total: chars.length }
    : { text: all, truncated: false, total: chars.length };
}

async function extract(file: UploadedFile, mime: string, extractor: Extractor): Promise<FileRead> {
  const bytes = new Uint8Array(await file.bytes());
  const { response, status } = await extractor(buildExtractRequest(mime, toBase64(bytes)));
  const usd = extractionUsd(response, status);
  const read = response ? extractedText(response) : null;
  if (read) return { ok: true, name: cleanLabel(file.name), usd, ...keepStart(read) };
  // 429 (quota or the key's cap) and 403 (key refused) are the provider's cap; no body at all is a failed service; a body with nothing in it is the file's own
  const capped = status === 429 || status === 403;
  return { ok: false, code: capped ? 'capped' : response ? 'unreadable' : 'extract_failed', usd };
}

/** The text of an upload with what reading it cost, or why it could not be read. Never throws for a file problem. */
export async function readClarifyFile(file: UploadedFile, extractor: Extractor): Promise<FileRead> {
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, code: 'too_large', usd: 0 };
  const kind = classifyUpload(file.name, file.type);
  if (kind.kind === 'unsupported') return { ok: false, code: 'unsupported', usd: 0 };
  if (kind.kind === 'extract') return await extract(file, kind.mime, extractor);
  const kept = keepStart(new TextDecoder('utf-8', { fatal: false }).decode(await file.bytes()));
  if (kept.total === 0) return { ok: false, code: 'unreadable', usd: 0 };
  return { ok: true, name: cleanLabel(file.name), usd: 0, ...kept };
}
