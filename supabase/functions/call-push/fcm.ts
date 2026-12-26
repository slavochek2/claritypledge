// P1738 Part B: Firebase Cloud Messaging (HTTP v1) from a service-account credential. The access token is cached per
// function instance until a minute before it expires (Cost Budget: about one mint per instance per hour).
// The credential never leaves this module: never logged, never returned, never in an error message.
import type { SendOutcome } from './handler.ts';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export function parseServiceAccount(raw: string): ServiceAccount | null {
  try {
    const v = JSON.parse(raw) as Partial<ServiceAccount> & { type?: string };
    if (v.type !== 'service_account' || !v.project_id || !v.client_email || !v.private_key) return null;
    return { project_id: v.project_id, client_email: v.client_email, private_key: v.private_key };
  } catch {
    return null;
  }
}

/** A request to Google that hangs is a failed send: the caller's own time is limited (web.ts, the arithmetic of one run). */
export const FCM_TIMEOUT_MS = 5000;

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlText = (s: string) => b64url(enc.encode(s));

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

export function makeFcm(sa: ServiceAccount, fetchFn: typeof fetch = fetch) {
  let cached: { token: string; until: number } | null = null;
  let keyPromise: Promise<CryptoKey> | null = null;
  let minting: Promise<string> | null = null;

  async function accessToken(): Promise<string> {
    const nowS = Math.floor(Date.now() / 1000);
    if (cached && cached.until > nowS + 60) return cached.token;
    // P1930: many sends start at once; they share one mint.
    minting ??= mint(nowS).finally(() => { minting = null; });
    return await minting;
  }

  async function mint(nowS: number): Promise<string> {
    // A failed import is not kept: the next send tries again (review round 4).
    keyPromise ??= importKey(sa.private_key).catch((e) => { keyPromise = null; throw e; });
    const key = await keyPromise;
    const unsigned = b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64urlText(JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowS,
      exp: nowS + 3600,
    }));
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)));
    const res = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
      signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`token exchange ${res.status}`);
    const j = await res.json() as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error('token exchange: no token');
    cached = { token: j.access_token, until: nowS + (j.expires_in ?? 3600) };
    return j.access_token;
  }

  /** One data message, high priority. 'unregistered' only for Firebase's own verdict that the token is dead. */
  async function send(token: string, data: Record<string, string>, ttlSeconds: number): Promise<SendOutcome> {
    try {
      const res = await fetchFn(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` },
        body: JSON.stringify({ message: { token, data, android: { priority: 'HIGH', ttl: `${ttlSeconds}s` } } }),
        signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
      });
      if (res.ok) return 'sent';
      const text = await res.text();
      if (res.status === 404 || /"UNREGISTERED"/.test(text)) return 'unregistered';
      if (res.status === 401) cached = null; // a revoked or expired token: mint again next time
      return 'failed';
    } catch {
      return 'failed';
    }
  }

  return { send };
}
