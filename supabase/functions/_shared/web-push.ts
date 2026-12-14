// P1812: browser Web Push from WebCrypto alone, no dependency.
// Encryption: RFC 8291 (message encryption) with RFC 8188 aes128gcm, one record. Identification: RFC 8292 (VAPID, ES256).
// Nothing here logs, and no error text leaves this module: an endpoint, a key or a message never appears in a log line.
// The sender never throws; send() answers 'sent', 'unregistered' (the browser's address is dead or unusable) or 'failed'.

export type WebPushOutcome = 'sent' | 'unregistered' | 'failed';

export interface VapidConfig {
  /** base64url of the 65-byte uncompressed P-256 point (the public half `web-push generate-vapid-keys` prints). */
  publicKey: string;
  /** base64url of the 32-byte private scalar. */
  privateKey: string;
  /** mailto: or https: contact the push service may use. */
  subject: string;
}

export interface WebDevice {
  endpoint: string;
  /** base64url, 65 bytes: the browser's public key. */
  p256dh: string;
  /** base64url, 16 bytes: the browser's authentication secret. */
  auth: string;
}

export interface SendOptions {
  ttlSeconds: number;
  urgency: 'high' | 'normal';
  /** Replaces an earlier undelivered message with the same topic. Up to 32 URL-safe characters. */
  topic?: string;
}

/** Plaintext limit. The caller trims; a larger payload is refused with 'failed' and nothing is sent. */
export const MAX_PAYLOAD_BYTES = 3000;
const RECORD_SIZE = 4096;
const FETCH_TIMEOUT_MS = 5_000; // call-push's run budget counts on this (call-push/web.ts)
const JWT_LIFETIME_S = 11 * 3600; // RFC 8292 allows at most 24 h; the brief caps it at 12 h
const JWT_REFRESH_MARGIN_S = 10 * 60;

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Throws on anything that is not base64 or base64url. */
export function b64urlDecode(text: string): Bytes {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error('b64');
  const bin = atob(s.padEnd(Math.ceil(s.length / 4) * 4, '='));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function concat(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * The same rule as the database's _push_endpoint_ok (20261214161348_p1812_phone_alerts.sql): https, no user info, no port,
 * the host exactly fcm.googleapis.com or on a dot boundary under push.services.mozilla.com, push.apple.com, or under
 * notify.windows.com. Checked again before every fetch, because a stored address is data and this call is a server's.
 */
const ENDPOINT_RE =
  /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)\/[A-Za-z0-9_:.~%/?=&+-]+$/;

export function endpointAllowed(endpoint: unknown): endpoint is string {
  return typeof endpoint === 'string' && endpoint.length >= 30 && endpoint.length <= 1024 && ENDPOINT_RE.test(endpoint);
}

/** The settings, or null when any is missing or malformed. */
export function parseVapid(raw: { publicKey?: unknown; privateKey?: unknown; subject?: unknown } | null | undefined): VapidConfig | null {
  try {
    const { publicKey, privateKey, subject } = raw ?? {};
    if (typeof publicKey !== 'string' || typeof privateKey !== 'string' || typeof subject !== 'string') return null;
    const pub = b64urlDecode(publicKey.trim());
    const priv = b64urlDecode(privateKey.trim());
    if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32) return null;
    const sub = subject.trim();
    if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+[^\s]*)$/.test(sub)) return null;
    return { publicKey: b64urlEncode(pub), privateKey: b64urlEncode(priv), subject: sub };
  } catch {
    return null;
  }
}

function jwk(pub: Bytes, priv?: Bytes): JsonWebKey {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: b64urlEncode(pub.slice(1, 33)),
    y: b64urlEncode(pub.slice(33, 65)),
    ...(priv ? { d: b64urlEncode(priv) } : {}),
  };
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export interface EncryptInject {
  /** Tests only: the application server's key pair (base64url public 65 bytes, private 32 bytes) and the 16-byte salt. */
  serverKey?: { publicKey: string; privateKey: string };
  salt?: Bytes;
}

/** RFC 8291 section 3 plus RFC 8188: the request body for one browser. Throws on an unusable device key. */
export async function encryptWebPush(
  plaintext: Bytes,
  device: { p256dh: string; auth: string },
  inject: EncryptInject = {},
): Promise<Bytes> {
  const uaPublic = b64urlDecode(device.p256dh);
  const authSecret = b64urlDecode(device.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4 || authSecret.length !== 16) throw new Error('device key');
  if (plaintext.length + 17 > RECORD_SIZE) throw new Error('too long');
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);

  let asPrivate: CryptoKey;
  let asPublic: Bytes;
  if (inject.serverKey) {
    asPublic = b64urlDecode(inject.serverKey.publicKey);
    asPrivate = await crypto.subtle.importKey('jwk', jwk(asPublic, b64urlDecode(inject.serverKey.privateKey)), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
    asPrivate = pair.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const salt = inject.salt ?? crypto.getRandomValues(new Uint8Array(16));
  if (salt.length !== 16) throw new Error('salt');

  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asPrivate, 256));
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdh, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const record = concat(plaintext, new Uint8Array([2])); // 0x02: the last record's delimiter
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, record));

  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

export function makeWebPush(vapid: VapidConfig, fetchFn: typeof fetch = fetch) {
  let signKey: Promise<CryptoKey> | null = null;
  const jwts = new Map<string, { jwt: string; exp: number }>();

  function key(): Promise<CryptoKey> {
    // A failed import is not kept: the next send tries again.
    signKey ??= crypto.subtle
      .importKey('jwk', jwk(b64urlDecode(vapid.publicKey), b64urlDecode(vapid.privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
      .catch((e) => {
        signKey = null;
        throw e;
      });
    return signKey;
  }

  /** The signed claim for one push service, reused until shortly before it expires. */
  async function authorization(origin: string): Promise<string> {
    const nowS = Math.floor(Date.now() / 1000);
    let hit = jwts.get(origin);
    if (!hit || hit.exp - nowS < JWT_REFRESH_MARGIN_S) {
      const exp = nowS + JWT_LIFETIME_S;
      const unsigned = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' +
        b64urlEncode(enc.encode(JSON.stringify({ aud: origin, exp, sub: vapid.subject })));
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await key(), enc.encode(unsigned)));
      hit = { jwt: `${unsigned}.${b64urlEncode(sig)}`, exp };
      jwts.set(origin, hit);
    }
    return `vapid t=${hit.jwt}, k=${vapid.publicKey}`;
  }

  async function send(device: WebDevice, payload: object, opts: SendOptions): Promise<WebPushOutcome> {
    // The address is checked before anything else, so a refused one costs no key work and no request.
    if (!endpointAllowed(device?.endpoint)) return 'unregistered';
    let body: Bytes;
    try {
      const plain = enc.encode(JSON.stringify(payload));
      if (plain.length > MAX_PAYLOAD_BYTES) return 'failed';
      try {
        body = await encryptWebPush(plain, device);
      } catch {
        return 'unregistered'; // the stored keys cannot be used, so this registration never will work
      }
      const headers: Record<string, string> = {
        Authorization: await authorization(new URL(device.endpoint).origin),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(Math.max(0, Math.floor(opts.ttlSeconds))),
        Urgency: opts.urgency,
      };
      if (opts.topic && /^[A-Za-z0-9_-]{1,32}$/.test(opts.topic)) headers.Topic = opts.topic;
      const res = await fetchFn(device.endpoint, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      await res.body?.cancel().catch(() => {});
      if (res.status >= 200 && res.status < 300) return 'sent';
      if (res.status === 404 || res.status === 410) return 'unregistered';
      if (res.status === 401 || res.status === 403) jwts.clear(); // a rejected claim is minted again next time
      return 'failed';
    } catch {
      return 'failed';
    }
  }

  /** True when the private key signs what the public key verifies. The shapes alone cannot tell two halves of different pairs apart. */
  let pair: Promise<boolean> | null = null;
  function ready(): Promise<boolean> {
    pair ??= (async () => {
      try {
        const probe = enc.encode('pair');
        const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await key(), probe);
        const pub = await crypto.subtle.importKey('raw', b64urlDecode(vapid.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, probe);
      } catch {
        return false;
      }
    })();
    return pair;
  }

  return { send, ready };
}
