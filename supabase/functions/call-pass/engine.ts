/**
 * P1711: the call engine's room API (LiveKit RoomService over Twirp JSON), called only by the server.
 * Every call signs a 60-second admin token holding only the grants that call needs.
 *
 * Twirp JSON field names arrive as the proto names (snake_case) from the server; camelCase is also read, so a server
 * that emits either works. Enum values arrive as names ("CAMERA") or numbers (1); both are read.
 */
import { mintAdminToken, type AdminGrants } from './token.ts';

export interface EngineConfig {
  apiKey: string;
  apiSecret: string;
  /** The client URL (wss://...). The room API is the same host over https. */
  url: string;
}

/** P1780: one connection's screen share as the engine reports it. */
export interface EngineScreen { track: string; width: number | null; height: number | null; count: number; tracks: string[] }

export interface EngineParticipant {
  sid: string;
  identity: string;
  /** Unix seconds. */
  joinedAt: number | null;
  /** A camera track is published and not muted. */
  camera: boolean;
  /** The login session attribute from the pass, or null. */
  session: string | null;
  /** P1780: a published, unmuted screen share, with its size when the engine reports one, and how many unmuted screen
   *  shares this connection has (an honest page has one); null when none. */
  screen: EngineScreen | null;
  /** P1865: sids of the published, unmuted microphone tracks. Optional in the type so older fakes still fit;
   *  parseParticipant always sets it. */
  mics?: string[];
}

export interface Engine {
  createRoom(name: string, maxParticipants: number, emptyTimeoutSeconds: number): Promise<void>;
  /** Room names, only those starting with `prefix`. */
  listRooms(prefix: string): Promise<string[]>;
  deleteRoom(name: string): Promise<void>;
  /** null when the room does not exist. */
  listParticipants(room: string): Promise<EngineParticipant[] | null>;
  removeParticipant(room: string, identity: string): Promise<void>;
  /**
   * P1780: ends one screen share by muting that track on the server (MutePublishedTrack); the person stays and keeps
   * the right to share again. Their page stops its capture when it sees its share muted.
   */
  endShare(room: string, identity: string, trackSid: string): Promise<void>;
  /**
   * P1780: takes back this connection's right to share (the call is over the size limit), leaving them in the call.
   * UpdateParticipant replaces the permission, so every other field restates what the pass grants. Whether LiveKit
   * also unpublishes a running share on this is not relied on: the sweep mutes the track with endShare as well.
   */
  stopShare(room: string, identity: string): Promise<void>;
}

/** P1865: the engine as the host controls use it. Muting only ever sends muted: true; nothing here can unmute. */
export interface HostEngine extends Engine {
  /** Mutes one published track (MutePublishedTrack, muted: true). A track or room that is gone counts as done. */
  muteTrack(room: string, identity: string, trackSid: string): Promise<void>;
}

export class EngineError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(`EngineError ${status} ${code}`);
    this.name = 'EngineError';
  }
}

export function httpBase(url: string): string {
  return url.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '');
}

const CAMERA_SOURCE = new Set(['CAMERA', 1]);
const SCREEN_SOURCE = new Set(['SCREEN_SHARE', 3]);
const MICROPHONE_SOURCE = new Set(['MICROPHONE', 2]);
const DISCONNECTED_STATE = new Set(['DISCONNECTED', 3]);

// The engine's JSON is read field by field, each checked before use.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function pick(o: Json, snake: string, camel: string): Json {
  return o?.[snake] ?? o?.[camel];
}

export function parseParticipant(p: Json): EngineParticipant | null {
  const sid = typeof p?.sid === 'string' ? p.sid : null;
  const identity = typeof p?.identity === 'string' ? p.identity : null;
  if (!sid || identity === null) return null;
  if (DISCONNECTED_STATE.has(p?.state)) return null;
  const joinedRaw = pick(p, 'joined_at', 'joinedAt');
  const joined = joinedRaw === undefined || joinedRaw === null ? null : Number(joinedRaw);
  const tracks: Json[] = Array.isArray(p?.tracks) ? p.tracks : [];
  const camera = tracks.some((t) => CAMERA_SOURCE.has(t?.source) && t?.muted !== true);
  const session = p?.attributes && typeof p.attributes.session === 'string' && p.attributes.session ? p.attributes.session : null;
  const screens = tracks.filter((t) => SCREEN_SOURCE.has(t?.source) && t?.muted !== true && typeof t?.sid === 'string' && t.sid);
  const shared = screens[0];
  const size = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const screen = shared ? { track: shared.sid as string, width: size(shared.width), height: size(shared.height), count: screens.length, tracks: screens.map((t) => t.sid as string) } : null;
  const mics = tracks
    .filter((t) => MICROPHONE_SOURCE.has(t?.source) && t?.muted !== true && typeof t?.sid === 'string' && t.sid)
    .map((t) => t.sid as string);
  return { sid, identity, joinedAt: Number.isFinite(joined) && (joined as number) > 0 ? joined : null, camera, session, screen, mics };
}

/** Each engine request gives up after this long; the sweep's time limits count on it (review round 25, Opus 3). */
export const ENGINE_REQUEST_MS = 10_000;

export function makeEngine(cfg: EngineConfig, now: () => number, fetchFn: typeof fetch = fetch): HostEngine {
  const base = httpBase(cfg.url);

  async function call(method: string, grants: AdminGrants, body: Record<string, unknown>): Promise<Json> {
    const token = await mintAdminToken(cfg.apiKey, cfg.apiSecret, grants, now());
    const res = await fetchFn(`${base}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ENGINE_REQUEST_MS),
    });
    const text = await res.text();
    let parsed: Json = null;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = null;
    }
    if (!res.ok) throw new EngineError(res.status, typeof parsed?.code === 'string' ? parsed.code : 'unknown');
    return parsed ?? {};
  }

  const isNotFound = (e: unknown) => e instanceof EngineError && (e.status === 404 || e.code === 'not_found');

  return {
    async createRoom(name, maxParticipants, emptyTimeoutSeconds) {
      await call('CreateRoom', { roomCreate: true }, {
        name,
        max_participants: maxParticipants,
        empty_timeout: emptyTimeoutSeconds,
        departure_timeout: 20,
      });
    },
    async listRooms(prefix) {
      const r = await call('ListRooms', { roomList: true }, {});
      const rooms: Json[] = Array.isArray(r?.rooms) ? r.rooms : [];
      return rooms.map((x) => x?.name).filter((n): n is string => typeof n === 'string' && n.startsWith(prefix));
    },
    async deleteRoom(name) {
      try {
        await call('DeleteRoom', { roomCreate: true }, { room: name });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
    async listParticipants(room) {
      try {
        const r = await call('ListParticipants', { roomAdmin: true, room }, { room });
        const list: Json[] = Array.isArray(r?.participants) ? r.participants : [];
        return list.map(parseParticipant).filter((p): p is EngineParticipant => p !== null);
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },
    async endShare(room, identity, trackSid) {
      try {
        await call('MutePublishedTrack', { roomAdmin: true, room }, { room, identity, track_sid: trackSid, muted: true });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
    async muteTrack(room, identity, trackSid) {
      try {
        await call('MutePublishedTrack', { roomAdmin: true, room }, { room, identity, track_sid: trackSid, muted: true });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
    async stopShare(room, identity) {
      try {
        await call('UpdateParticipant', { roomAdmin: true, room }, {
          room,
          identity,
          permission: {
            can_subscribe: true,
            can_publish: true,
            can_publish_data: false,
            can_publish_sources: ['MICROPHONE', 'CAMERA'],
            can_update_metadata: false,
          },
        });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
    async removeParticipant(room, identity) {
      try {
        await call('RemoveParticipant', { roomAdmin: true, room }, { room, identity });
      } catch (e) {
        if (!isNotFound(e)) throw e;
      }
    },
  };
}
