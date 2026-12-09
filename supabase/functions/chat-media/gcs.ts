/**
 * P1813: chat-media's storage helpers. Signing, reading and deleting come from chat-voice's gcs.ts
 * (unchanged); this file adds only what photos need: JPEG PUT headers and a server-side upload.
 */
export {
  createGcsSigner, deleteObject, downloadObjectCapped, signUrl, urlSignerFor,
  type GcsSigner, type UrlSigner,
} from '../chat-voice/gcs.ts';
import { signUrl, type GcsSigner } from '../chat-voice/gcs.ts';

/** Signed headers of a client PUT: JPEG only, size-capped to the declared bytes, create-only. */
export function jpegPutHeaders(declaredBytes: number): Record<string, string> {
  return {
    'content-type': 'image/jpeg',
    'x-goog-content-length-range': `1,${declaredBytes}`,
    'x-goog-if-generation-match': '0',
  };
}

const UPLOAD_TIMEOUT_MS = 30_000;

/** Server-side PUT of cleaned bytes: signs a PUT (not create-only: a retried commit may rewrite the same permanent key) and sends it. */
export async function uploadObject(
  signer: Pick<GcsSigner, 'bucket' | 'clientEmail' | 'privateKey'>, objectPath: string, bytes: Uint8Array,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const headers = { 'content-type': 'image/jpeg' };
  const url = await signUrl(signer, { method: 'PUT', objectPath, extensionHeaders: headers, expiresSeconds: 120 });
  const res = await fetchImpl(url, { method: 'PUT', headers, body: bytes as unknown as BodyInit, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`GCS upload returned ${res.status}`);
}
