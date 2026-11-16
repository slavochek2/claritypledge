/**
 * P1688: a LiveKit access token, signed by hand (HS256 over Web Crypto, no dependency).
 * A LiveKit token is a standard JWT: iss = API key, sub = identity, name, nbf, exp, and a `video` claim holding the grants.
 */

export const PASS_TTL_SECONDS = 300;

export interface PassInput {
  apiKey: string;
  apiSecret: string;
  identity: string;
  /** Omitted from the token when null; never taken from a request. */
  name: string | null;
  room: string;
  /** Unix seconds. */
  now: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const b64urlJson = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));

export async function mintCallToken(input: PassInput): Promise<string> {
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: Record<string, unknown> = {
    iss: input.apiKey,
    sub: input.identity,
    nbf: input.now,
    exp: input.now + PASS_TTL_SECONDS,
    video: {
      room: input.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: ['microphone', 'camera'],
      canPublishData: false,
      // Stated, not left to the engine's default: a person must not rewrite the name the database gave them.
      canUpdateOwnMetadata: false,
    },
  };
  // A name that is only spaces would show as a blank tile; treat it as no name.
  const name = input.name?.trim();
  if (name) payload.name = name;

  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const key = await crypto.subtle.importKey('raw', enc.encode(input.apiSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(signingInput)));
  return `${signingInput}.${b64url(sig)}`;
}
