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
  | { kind: 'ok'; guest?: boolean }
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

export interface HostReply { status: number; body: Record<string, unknown> }

export async function runHostAction(
  userId: string,
  req: HostRequest,
  hostAct: HostActFn,
  engine: HostEngineDeps,
  room: (callId: string) => string,
): Promise<HostReply> {
  const result = await hostAct(userId, req.callId, req.action, req.target);
  if (result.kind === 'refused') return { status: 403, body: { error: 'refused', reason: 'not_host' } };
  if (result.kind === 'malformed') return { status: 400, body: { error: 'bad_request' } };

  const roomName = room(req.callId);

  if (req.action === 'let_in') return { status: 200, body: { ok: true } };

  if (req.action === 'remove') {
    // The removal is already written; a failed disconnect is covered by the one-minute check (spec section 4).
    try {
      await engine.removeParticipant(roomName, req.target as string);
    } catch (e) {
      console.error('[call-pass] host remove: engine step failed:', e instanceof Error ? e.name : typeof e);
    }
    return { status: 200, body: { ok: true, guest: result.guest === true } };
  }

  // mute / mute_all: list the room once, then mute every open microphone of the target (or of everyone but the host).
  const people = await engine.listParticipants(roomName);
  const jobs: Array<() => Promise<void>> = [];
  for (const p of people ?? []) {
    const id = p.identity.toLowerCase();
    const wanted = req.action === 'mute' ? id === req.target : id !== userId.toLowerCase();
    if (!wanted) continue;
    for (const sid of p.mics ?? []) jobs.push(() => engine.muteTrack(roomName, p.identity, sid));
  }
  const failed = await runLimited(jobs, MUTE_CONCURRENCY);
  if (failed === 0) return { status: 200, body: { ok: true } };
  return req.action === 'mute_all'
    ? { status: 502, body: { error: 'partial' } }
    : { status: 500, body: { error: 'failed' } };
}
