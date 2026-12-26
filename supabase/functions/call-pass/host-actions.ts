/**
 * P1865: the host's call controls (mute, mute all, remove, let in) as request types of call-pass.
 *
 * The person acting is only ever the verified user. The DATABASE decides whether they are the host of that running call
 * (hostAct); for remove it writes the removal FIRST, and only then is the person disconnected. The engine steps never
 * unmute anyone: the only track request sent is muted: true. No request is retried.
 */
import type { HostEngine } from './engine.ts';

export const HOST_ACTIONS = ['mute', 'mute_all', 'remove', 'let_in'] as const;
export type HostAction = (typeof HOST_ACTIONS)[number];

/** What the database said. `refused` is 42501 (not the host), `malformed` is 22023. Any other error is thrown. */
export type HostActResult =
  /** `rooms` (P1908): the call's open breakout rooms; the person may be in any of them. */
  | { kind: 'ok'; guest?: boolean; rooms?: string[] }
  | { kind: 'refused' }
  | { kind: 'malformed' };

export type HostActFn = (userId: string, callId: string, action: HostAction, target: string | null) => Promise<HostActResult>;

export type HostEngineDeps = Pick<HostEngine, 'listParticipants' | 'removeParticipant' | 'muteTrack'>;

export interface HostRequest { action: HostAction; callId: string; target: string | null }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when a parsed body is a host action request (it carries `action`). */
export function isHostBody(body: unknown): boolean {
  return typeof body === 'object' && body !== null && !Array.isArray(body) && 'action' in body;
}

/** The validated request, or null for any body that is not exactly that shape. */
export function parseHostRequest(body: unknown): HostRequest | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if ('conversationId' in b) return null;
  const action = HOST_ACTIONS.find((a) => a === b.action);
  if (!action) return null;
  if (typeof b.callId !== 'string' || !UUID_RE.test(b.callId)) return null;
  const callId = b.callId.toLowerCase();
  if (action === 'mute_all') {
    if (b.target !== undefined && b.target !== null) return null;
    return { action, callId, target: null };
  }
  if (typeof b.target !== 'string' || !UUID_RE.test(b.target)) return null;
  return { action, callId, target: b.target.toLowerCase() };
}

/** At most this many engine requests are in flight at once during a mute. */
export const MUTE_CONCURRENCY = 8;

/** P1908: a mute looks this many times more for someone between two rooms, this long apart. */
export const MOVING_LOOKS = 2;
export const MOVING_WAIT_MS = 1500;

/** Runs `jobs` with at most `limit` in flight; every job runs; resolves to how many failed. Logs at most ONE line per
 *  call, however many jobs fail: the spec's cost budget is one log line per failed press (review round 1, Codex). */
async function runLimited(jobs: Array<() => Promise<void>>, limit: number): Promise<number> {
  let next = 0;
  let failed = 0;
  let firstError = '';
  const worker = async () => {
    for (;;) {
      const at = next++;
      if (at >= jobs.length) return;
      try {
        await jobs[at]();
      } catch (e) {
        failed++;
        if (!firstError) firstError = e instanceof Error ? e.name : typeof e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  if (failed > 0) console.error('[call-pass] host mute failed:', firstError, `(${failed} of ${jobs.length})`);
  return failed;
}

async function removeEverywhere(target: string, engine: HostEngineDeps, rooms: string[]): Promise<void> {
  const steps = await Promise.allSettled(rooms.map((r) => engine.removeParticipant(r, target)));
  const bad = steps.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (bad) console.error('[call-pass] host remove: engine step failed:', bad.reason instanceof Error ? bad.reason.name : typeof bad.reason);
}

/** Mutes every open microphone of the target, or of everyone but the host, in every room of the call. Returns how many failed.
 *  P1908: someone moving between rooms is in none of them for a moment, holding a pass from before the press (a later pass
 *  tells them itself). While rooms are open the rooms are listed again for whoever was missing: a person already seen
 *  is left alone, so turning their own microphone back on holds. */
async function muteWanted(req: HostRequest, userId: string, engine: HostEngineDeps, rooms: string[], wait: (ms: number) => Promise<void>): Promise<number> {
  const wanted = (id: string) => (req.action === 'mute' ? id === req.target : id !== userId.toLowerCase());
  const seen = new Set<string>();
  let failed = 0;
  for (let look = 0; look <= (rooms.length > 1 ? MOVING_LOOKS : 0); look++) {
    if (look > 0) {
      if (req.action === 'mute' && seen.has(req.target as string)) break;
      await wait(MOVING_WAIT_MS);
    }
    const listed = await Promise.all(rooms.map(async (r) => ((await engine.listParticipants(r)) ?? []).map((p) => ({ r, p }))));
    const here = listed.flat().filter(({ p }) => wanted(p.identity.toLowerCase()) && !seen.has(p.identity.toLowerCase()));
    here.forEach(({ p }) => seen.add(p.identity.toLowerCase()));
    failed += await runLimited(here.flatMap(({ r, p }) => (p.mics ?? []).map((sid) => () => engine.muteTrack(r, p.identity, sid))), MUTE_CONCURRENCY);
  }
  return failed;
}

export interface HostReply { status: number; body: Record<string, unknown> }

export async function runHostAction(
  userId: string,
  req: HostRequest,
  hostAct: HostActFn,
  engine: HostEngineDeps,
  room: (callId: string) => string,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<HostReply> {
  const result = await hostAct(userId, req.callId, req.action, req.target);
  if (result.kind === 'refused') return { status: 403, body: { error: 'refused', reason: 'not_host' } };
  if (result.kind === 'malformed') return { status: 400, body: { error: 'bad_request' } };

  const rooms = [req.callId, ...(result.rooms ?? [])].map(room);

  if (req.action === 'let_in') return { status: 200, body: { ok: true } };

  if (req.action === 'remove') {
    // The removal is already written; a failed disconnect is covered by the one-minute check (spec section 4).
    await removeEverywhere(req.target as string, engine, rooms);
    return { status: 200, body: { ok: true, guest: result.guest === true } };
  }

  const failed = await muteWanted(req, userId, engine, rooms, wait);
  if (failed === 0) return { status: 200, body: { ok: true } };
  return req.action === 'mute_all'
    ? { status: 502, body: { error: 'partial' } }
    : { status: 500, body: { error: 'failed' } };
}
