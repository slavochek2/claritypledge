/**
 * P1688, P1711: LiveKit access tokens, signed by hand (HS256 over Web Crypto, no dependency).
 * A LiveKit token is a standard JWT: iss = API key, sub = identity, name, nbf, exp, a `video` claim holding the grants,
 * and an optional `attributes` claim (participant attributes the engine shows the server; the person cannot change
 * them while canUpdateOwnMetadata is false).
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
  /** Unix seconds. The pass never outlives this (the call's end, P1711 D3). Omitted: now + PASS_TTL_SECONDS. */
  notAfter?: number;
  /** Participant attributes, e.g. the login session the pass was issued to (P1711 D3). */
  attributes?: Record<string, string>;
  /** P1780: the pass may also publish a screen share (never its sound). */
  share?: boolean;
}

/** P1780: what a pass may publish. Never `screen_share_audio`: no sound is shared. */
export function publishSources(share: boolean): string[] {
  return share ? ['microphone', 'camera', 'screen_share'] : ['microphone', 'camera'];
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const b64urlJson = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));

async function sign(payload: Record<string, unknown>, secret: string): Promise<string> {
  const header = { alg: 'HS256', typ: 'JWT' };
  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(signingInput)));
  return `${signingInput}.${b64url(sig)}`;
}

export async function mintCallToken(input: PassInput): Promise<string> {
  const exp = Math.min(input.now + PASS_TTL_SECONDS, input.notAfter ?? Number.POSITIVE_INFINITY);
  const payload: Record<string, unknown> = {
    iss: input.apiKey,
    sub: input.identity,
    nbf: input.now,
    exp,
    video: {
      room: input.room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: publishSources(!!input.share),
      // P1799 Solution §1: the device that starts a recording tells the call at once. A data message only makes the
      // others re-read the recording from the server (rate-limited), so what it says is never trusted.
      canPublishData: true,
      // Stated, not left to the engine's default: a person must not rewrite the name the database gave them, nor the
      // session attribute the sweep reads.
      canUpdateOwnMetadata: false,
    },
  };
  // A name that is only spaces would show as a blank tile; treat it as no name.
  const name = input.name?.trim();
  if (name) payload.name = name;
  if (input.attributes && Object.keys(input.attributes).length > 0) payload.attributes = input.attributes;
  return await sign(payload, input.apiSecret);
}

/** The server's own token for the engine's room API (P1711). Lives 60 seconds; never handed to a client. */
export interface AdminGrants {
  roomCreate?: boolean;
  roomList?: boolean;
  roomAdmin?: boolean;
  room?: string;
}

export async function mintAdminToken(apiKey: string, apiSecret: string, grants: AdminGrants, now: number): Promise<string> {
  return await sign({ iss: apiKey, sub: 'call-pass-server', nbf: now, exp: now + 60, video: grants }, apiSecret);
}
