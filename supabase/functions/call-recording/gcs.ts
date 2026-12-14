/**
 * P1799 §8, §12: the recordings bucket, as the call-recording function uses it.
 *
 * The function holds the bucket's own service-account key (GCS_RECORDING_SERVICE_ACCOUNT_KEY, objectUser on the
 * recordings bucket only, plus permission to run the combine job). Server-side calls use a short-lived OAuth token minted
 * from that key; the browser never receives a token or a signed upload URL for anything but one object:
 *
 * - Upload: the function STARTS a resumable upload for one named object (create-only: ifGenerationMatch=0) and hands the
 *   browser the session URI, which can write that object and nothing else. The request carries the page's Origin, so the
 *   session answers the browser with CORS for that origin.
 * - Download: a V4-signed GET, path style (`storage.googleapis.com/<bucket>/<object>`, the one host prod CSP allows),
 *   valid six hours, with a download file name.
 * - The tick lists and deletes objects through the JSON API.
 *
 * Signing follows chat-voice/gcs.ts (P1576), which signs URLs only; it is not imported across functions because each
 * function deploys as its own bundle.
 */

import { attachmentHeader, ObjectExistsError } from './model.ts';

export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

export const GCS_HOST = 'storage.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
/** One server-side storage call. */
const STORAGE_TIMEOUT_MS = 20_000;

const enc = new TextEncoder();
const toHex = (buf: Uint8Array) => Array.from(buf).map((b) => b.toString(16).padStart(2, '0')).join('');
/** Base64 of any length (review r3): spreading more than about 100 KB into one fromCharCode call throws a RangeError. */
export function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const b64url = (bytes: Uint8Array) => base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function importKey(key: ServiceAccountKey): Promise<CryptoKey> {
  const pem = key.private_key.replace(/-----BEGIN PRIVATE KEY-----/, '').replace(/-----END PRIVATE KEY-----/, '').replace(/\s/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

async function rsaSign(key: CryptoKey, data: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(data)));
}

/** The storage calls the handler and the tick need. One interface, so tests stand in for the bucket. */
export interface RecordingBucket {
  /** Starts a create-only resumable upload of one object and returns its session URI. */
  startResumable(object: string, contentType: string, origin: string, metadata: Record<string, string>, bytes: number): Promise<string>;
  /** A signed GET valid `expiresSeconds`, offered as a download named `fileName`. */
  signDownload(object: string, fileName: string, expiresSeconds: number, now?: Date): Promise<string>;
  /** Every object name under a prefix (all pages, at most `max`). */
  list(prefix: string, max: number): Promise<string[]>;
  /** Deletes one object; a missing object counts as deleted. */
  remove(object: string): Promise<void>;
}

export interface GcpClient {
  bucket: RecordingBucket;
  /** A token for other Google APIs (the combine job's run call). */
  accessToken(): Promise<string>;
}

export function gcpClient(key: ServiceAccountKey, bucketName: string, fetchImpl: typeof fetch = fetch): GcpClient {
  let keyP: Promise<CryptoKey> | null = null;
  let cached: { token: string; until: number } | null = null;
  const signingKey = () => (keyP ??= importKey(key));

  async function accessToken(): Promise<string> {
    const now = Date.now();
    if (cached && cached.until > now + 60_000) return cached.token;
    const iat = Math.floor(now / 1000);
    const header = b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
    const claims = b64url(enc.encode(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })));
    const sig = b64url(await rsaSign(await signingKey(), `${header}.${claims}`));
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${sig}` }),
      signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
    });
    // Status only: the token endpoint's error body can echo request details.
    if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in?: number };
    cached = { token: body.access_token, until: now + (body.expires_in ?? 3600) * 1000 };
    return body.access_token;
  }

  const api = `https://${GCS_HOST}/storage/v1/b/${encodeURIComponent(bucketName)}`;

  const bucket: RecordingBucket = {
    async startResumable(object, contentType, origin, metadata, bytes) {
      const url = `https://${GCS_HOST}/upload/storage/v1/b/${encodeURIComponent(bucketName)}/o`
        + `?uploadType=resumable&ifGenerationMatch=0&name=${encodeURIComponent(object)}`;
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${await accessToken()}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': contentType,
          // The whole object's size: the session refuses an upload of any other length.
          'X-Upload-Content-Length': String(bytes),
          // The session answers the browser with CORS for this origin.
          Origin: origin,
        },
        body: JSON.stringify({ name: object, contentType, metadata }),
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      const location = res.headers.get('Location');
      await res.body?.cancel();
      // ifGenerationMatch=0: the segment is already there, written by an earlier session whose answer the device lost.
      if (res.status === 412) throw new ObjectExistsError(object);
      if (!res.ok || !location) throw new Error(`resumable start returned ${res.status}`);
      return location;
    },

    async signDownload(object, fileName, expiresSeconds, now = new Date()) {
      return signV4Get(await signingKey(), key.client_email, bucketName, object, expiresSeconds, now,
        { 'response-content-disposition': attachmentHeader(fileName) });
    },

    async list(prefix, max) {
      const out: string[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({ prefix, fields: 'items(name),nextPageToken', maxResults: '1000' });
        if (pageToken) q.set('pageToken', pageToken);
        const res = await fetchImpl(`${api}/o?${q}`, {
          headers: { Authorization: `Bearer ${await accessToken()}` },
          signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
        });
        if (!res.ok) {
          await res.body?.cancel();
          throw new Error(`list returned ${res.status}`);
        }
        const body = (await res.json()) as { items?: Array<{ name: string }>; nextPageToken?: string };
        for (const it of body.items ?? []) out.push(it.name);
        pageToken = body.nextPageToken;
      } while (pageToken && out.length < max);
      return out.slice(0, max);
    },

    async remove(object) {
      const res = await fetchImpl(`${api}/o/${encodeURIComponent(object)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${await accessToken()}` },
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (res.status === 404 || res.status === 204 || res.status === 200) return;
      throw new Error(`delete returned ${res.status}`);
    },
  };

  return { bucket, accessToken };
}

function rfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** https://cloud.google.com/storage/docs/authentication/signatures — a GET with extra (signed) query parameters. */
export async function signV4Get(
  privateKey: CryptoKey, clientEmail: string, bucket: string, object: string, expiresSeconds: number, now: Date,
  extraQuery: Record<string, string> = {},
): Promise<string> {
  const timestamp = stamp(now);
  const scope = `${timestamp.slice(0, 8)}/auto/storage/goog4_request`;
  const query: Record<string, string> = {
    'X-Goog-Algorithm': 'GOOG4-RSA-SHA256',
    'X-Goog-Credential': `${clientEmail}/${scope}`,
    'X-Goog-Date': timestamp,
    'X-Goog-Expires': String(expiresSeconds),
    'X-Goog-SignedHeaders': 'host',
    ...extraQuery,
  };
  const canonicalQuery = Object.keys(query).sort().map((k) => `${rfc3986(k)}=${rfc3986(query[k])}`).join('&');
  const resource = `/${bucket}/${object.split('/').map(rfc3986).join('/')}`;
  const canonicalRequest = ['GET', resource, canonicalQuery, `host:${GCS_HOST}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const hash = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(canonicalRequest))));
  const stringToSign = ['GOOG4-RSA-SHA256', timestamp, scope, hash].join('\n');
  const signature = toHex(await rsaSign(privateKey, stringToSign));
  return `https://${GCS_HOST}${resource}?${canonicalQuery}&X-Goog-Signature=${signature}`;
}
