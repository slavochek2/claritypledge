/**
 * P1815: read and change ONE person's Ghost newsletter subscription, matched by their email.
 * Ghost Admin API, key "App newsletter switch" (GHOST_ADMIN_API_KEY, format "<id>:<hex secret>").
 * Subscribed = the member is on at least one newsletter. Turning on puts them on Ghost's default newsletters for a new member;
 * turning off removes them from all. Never creates a member: a person who is not a Ghost member gets null.
 */

export type NewsletterStatus = { member: false } | { member: true; subscribed: boolean };

export interface GhostConfig {
  adminUrl: string; // e.g. https://blog.claritypledge.com (no trailing slash)
  adminKey: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function b64url(bytes: Uint8Array | string): string {
  const s = typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes);
  return btoa(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

/** Ghost Admin token: HS256 JWT, kid = key id, aud = /admin/, 5 minutes. */
export async function ghostAdminToken(adminKey: string, nowMs: number): Promise<string> {
  const [id, secret] = adminKey.trim().split(':');
  if (!id || !secret || !/^[0-9a-f]+$/i.test(secret) || secret.length % 2 !== 0) {
    throw new Error('GHOST_ADMIN_API_KEY is not in <id>:<hex secret> form');
  }
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 300, aud: '/admin/' }));
  const key = await crypto.subtle.importKey('raw', hexToBytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}

/** An email that cannot be put inside Ghost's quoted filter safely is treated as "not a member". */
export function isFilterSafeEmail(email: string): boolean {
  return /^[^\s'"\\,()[\]]+@[^\s'"\\,()[\]]+$/.test(email);
}

interface GhostMember {
  id: string;
  email: string;
  newsletters?: { id: string }[];
}

async function ghost(cfg: GhostConfig, path: string, init: RequestInit = {}): Promise<unknown> {
  const f = cfg.fetchFn ?? fetch;
  const token = await ghostAdminToken(cfg.adminKey, (cfg.now ?? Date.now)());
  const res = await f(`${cfg.adminUrl}/ghost/api/admin${path}`, {
    ...init,
    // A hung Ghost fails fast as a 502 instead of holding the function until the platform kills it.
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Ghost ${token}`, 'Content-Type': 'application/json', 'Accept-Version': 'v5.0' },
  });
  if (!res.ok) throw new Error(`Ghost ${init.method ?? 'GET'} ${path.split('?')[0]} failed: ${res.status}`);
  return res.json();
}

async function findMember(cfg: GhostConfig, email: string): Promise<GhostMember | null> {
  if (!isFilterSafeEmail(email)) return null;
  const want = email.toLowerCase();
  const q = new URLSearchParams({ filter: `email:'${want}'`, limit: '2', include: 'newsletters' });
  const data = (await ghost(cfg, `/members/?${q}`)) as { members?: GhostMember[] };
  // Exact match only: the filter is Ghost's, the decision of whose subscription this is stays ours.
  const hits = (data.members ?? []).filter((m) => m.email?.toLowerCase() === want);
  return hits.length === 1 ? hits[0] : null;
}

export async function getNewsletterStatus(cfg: GhostConfig, email: string): Promise<NewsletterStatus> {
  const m = await findMember(cfg, email);
  if (!m) return { member: false };
  return { member: true, subscribed: (m.newsletters ?? []).length > 0 };
}

export async function setNewsletterSubscribed(cfg: GhostConfig, email: string, subscribed: boolean): Promise<NewsletterStatus> {
  const m = await findMember(cfg, email);
  if (!m) return { member: false };
  let newsletters: { id: string }[] = [];
  if (subscribed) {
    // Only the newsletters Ghost gives a new free member, never paid-only or opt-in ones they never chose.
    const q = new URLSearchParams({ filter: "status:active+subscribe_on_signup:true+visibility:members", limit: 'all' });
    const data = (await ghost(cfg, `/newsletters/?${q}`)) as { newsletters?: { id: string }[] };
    newsletters = (data.newsletters ?? []).map((n) => ({ id: n.id }));
    // Nothing to join would "succeed" as unsubscribed and snap the switch back with no word: fail loudly instead.
    if (newsletters.length === 0) throw new Error('Ghost has no default newsletter to subscribe to');
  }
  const res = (await ghost(cfg, `/members/${encodeURIComponent(m.id)}/`, {
    method: 'PUT',
    body: JSON.stringify({ members: [{ newsletters }] }),
  })) as { members?: GhostMember[] };
  const after = res.members?.[0];
  return { member: true, subscribed: (after?.newsletters ?? newsletters).length > 0 };
}
