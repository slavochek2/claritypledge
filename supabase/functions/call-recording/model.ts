/**
 * P1799: the call-recording function's model: object names, what the handler depends on, and the checks on what a request
 * may carry. Pure: no Deno, no network (handler.ts and tick.ts use it; handler.ts re-exports it).
 */

export const UPLOAD_SESSION_NOTE = 'resumable session for one object, create-only';
/** §8: a download link is valid six hours (a slow download of a 2 GB file takes about two). */
export const DOWNLOAD_TTL_SECONDS = 6 * 60 * 60;

/**
 * The name a download is saved under. The app sends it ("Ann 2026-12-14 Bob"), since only the app knows what this person
 * calls the chat; it names the caller's own copy and nothing else. Whatever a file system or the header could trip over
 * goes: control and text-direction characters, path and quote characters, leading dots. Nothing left: a plain name.
 */
export function downloadName(given: unknown, index: number): string {
  const clean = typeof given !== 'string' ? '' : [...given.normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, '')
    .replace(/[\\/:*?"<>|%;]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+/, '')]
    .slice(0, 120).join('').trim();
  return `${clean || (index === 0 ? 'Call recording' : `Call recording ${index}`)}.mp4`;
}

/** Both spellings of RFC 6266: plain letters for old readers, and the real name (any script) in UTF-8. */
export function attachmentHeader(fileName: string): string {
  const plain = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(fileName).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${utf8}`;
}
/** A segment name's limits (the database's own: span < 10000, segments <= 100000). */
export const MAX_SPAN = 9999;
export const MAX_SEQ = 99_999;
/** A segment's largest size: 10 s at 4 Mbit/s with sound is about 5 MB; the session refuses more than this (review r1). */
export const MAX_SEGMENT_BYTES = 32 * 1024 * 1024;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** What MediaRecorder reports (src/lib/recording/recorder-format.ts), codecs bounded. */
export const SEGMENT_TYPE_RE = /^(video|audio)\/(webm|mp4)(;codecs=[a-z0-9.,]{1,40})?$/;

export type Track = 'av' | 'audio';
export type Container = 'webm' | 'mp4';

const pad = (n: number, w: number) => String(n).padStart(w, '0');

/** The object a segment is stored as. Same shape as the client's segmentObjectName (segment-store.ts). */
export function segmentObject(rec: string, user: string, device: string, track: Track, span: number, seq: number, c: Container): string {
  return `${rec}/${user}/${device}/${track}/${pad(span, 4)}/${pad(seq, 6)}.${c}`;
}

/** The shared video of a recording (services/recording-combine/main.py writes it). */
export const combinedObject = (rec: string) => `${rec}/out/combined.mp4`;

/** Everything stored of one person: the segments of their devices, and the tracks built from them (main.py's names). */
export function personPrefixes(rec: string, user: string): string[] {
  if (!UUID_RE.test(rec) || !UUID_RE.test(user)) throw new Error('not a recording and a person');
  return [`${rec}/${user}/`, `${rec}/out/track-${user}-`];
}

/** The objects a device's finish report promises: every segment 0..segments-1 of every span. */
export function expectedObjects(rec: string, user: string, device: string, container: Container,
  spans: Array<{ track: Track; span: number; segments: number }>): string[] {
  const out: string[] = [];
  for (const s of spans) for (let i = 0; i < s.segments; i++) out.push(segmentObject(rec, user, device, s.track, s.span, i, container));
  return out;
}

export interface CallerDb {
  uploadCheck(recording: string, device: string): Promise<{ ok: true; container: Container } | { ok: false; reason: 'gone' | 'no_device' }>;
  /** The caller's readable recording's outputs (RLS), or null when it cannot read it. */
  outputs(recording: string): Promise<Array<{ object?: string; kind?: string }> | null>;
}

export interface DeviceToVerify {
  recording_id: string;
  user_id: string;
  device_id: string;
  container: Container;
  reported_at: string;
  spans: Array<{ track: Track; span: number; segments: number }>;
}

export interface ErasureDue {
  recording_id: string;
  user_id: string;
  /** The first pass also removes the combined video; by the second it is the rebuilt one. */
  first_pass: boolean;
}

export interface ServiceDb {
  devicesToVerify(now: Date, limit: number): Promise<DeviceToVerify[]>;
  deviceChecked(d: DeviceToVerify, complete: boolean): Promise<void>;
  expired(now: Date): Promise<Array<{ recording_id: string; purged_at: string | null }>>;
  markPurged(recording: string): Promise<void>;
  purge(recording: string): Promise<void>;
  /** Deleted accounts whose files are owed a deletion (founder 2026-12-12). */
  erasuresDue(now: Date): Promise<ErasureDue[]>;
  erasureDone(e: ErasureDue): Promise<void>;
  dueCombine(now: Date): Promise<string[]>;
  /** The manifest the job needs, or null when it is no longer due. */
  claim(recording: string, now: Date): Promise<Record<string, unknown> | null>;
  combineDone(recording: string, run: string, ok: boolean, outputs: unknown, firstFrameMs: number | null): Promise<boolean>;
}

export interface Bucket {
  /** `bytes` is the object's whole size: the storage service refuses a session that sends more. */
  startResumable(object: string, contentType: string, origin: string, metadata: Record<string, string>, bytes: number): Promise<string>;
  signDownload(object: string, fileName: string, expiresSeconds: number): Promise<string>;
  list(prefix: string, max: number): Promise<string[]>;
  remove(object: string): Promise<void>;
}

export interface HandlerDeps {
  corsHeaders: Record<string, string>;
  /** The page's origin, already resolved to an allowed one (cors.ts); the upload session answers it. */
  origin: string;
  envReady: boolean;
  getUserId(token: string): Promise<string | null>;
  callerDb(token: string): CallerDb;
  serviceDb: ServiceDb;
  bucket: Bucket;
  /** Starts the combine job for one claimed manifest. */
  startCombine(manifest: Record<string, unknown>): Promise<void>;
  cronSecretMatches(given: string | null): boolean;
  /** The tick honours `as_of` (expiry as of a later date, §12) only where this is true: never in production. */
  allowAsOf: boolean;
  now(): Date;
  log(msg: string): void;
}

/** A create-only start found the object already written (review r2, GLM 2): the device counts the segment as sent. */
export class ObjectExistsError extends Error {
  constructor(object: string) {
    super(`already stored: ${object}`);
  }
}

export const ERR = {
  unauthorized: 'Unauthorized',
  invalidBody: 'Invalid request body',
  badMode: 'Unknown mode',
  badRequest: 'Invalid fields',
  gone: 'gone',
  notYours: 'not your device',
  notFound: 'not found',
  upstream: 'storage unavailable',
  exists: 'already stored',
} as const;

export const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;


/** A sign-upload request's fields, checked; null when any is malformed. The track must match what the type carries: the
 *  sound recorder writes sound only, the picture-and-sound recorder writes video. */
export interface SegmentRequest {
  rec: string; dev: string; track: Track; span: number; seq: number; type: string; arrived: number | null; container: Container;
  bytes: number;
}

function segmentFieldsOk(b: Record<string, unknown>, nowMs: number): boolean {
  const { recording_id: rec, device_id: dev, track, span, seq, content_type: type, arrived_server_ms: arrived } = b;
  return typeof rec === 'string' && UUID_RE.test(rec) && typeof dev === 'string' && DEVICE_ID_RE.test(dev)
    && (track === 'av' || track === 'audio') && isInt(span, 0, MAX_SPAN) && isInt(seq, 0, MAX_SEQ)
    && typeof type === 'string' && SEGMENT_TYPE_RE.test(type) && isInt(b.bytes, 1, MAX_SEGMENT_BYTES)
    && (arrived === null || arrived === undefined || isInt(arrived, 1_600_000_000_000, nowMs + 86_400_000));
}

export function parseSegmentRequest(b: Record<string, unknown>, nowMs: number): SegmentRequest | null {
  if (!segmentFieldsOk(b, nowMs)) return null;
  const parts = SEGMENT_TYPE_RE.exec(b.content_type as string);
  if (!parts) return null;
  const [, kind, container] = parts;
  const track = b.track as Track;
  if ((track === 'audio') !== (kind === 'audio')) return null;
  return {
    rec: b.recording_id as string, dev: b.device_id as string, track, span: b.span as number, seq: b.seq as number,
    type: b.content_type as string, arrived: typeof b.arrived_server_ms === 'number' ? b.arrived_server_ms : null,
    container: container as Container, bytes: b.bytes as number,
  };
}

/** A combine-done request's header fields are well formed. */
export function combineHeaderOk(b: Record<string, unknown>): boolean {
  const { recording_id: rec, run_id: run, ok, first_frame_ms: ff } = b;
  return typeof rec === 'string' && UUID_RE.test(rec) && typeof run === 'string' && UUID_RE.test(run) && typeof ok === 'boolean'
    && (ff === null || ff === undefined || isInt(ff, 1_600_000_000_000, 4_000_000_000_000));
}

function outputOk(rec: string, o: Record<string, unknown>): boolean {
  return !!o && typeof o === 'object' && (o.kind === 'combined' || o.kind === 'track') && typeof o.object === 'string'
    && o.object.startsWith(`${rec}/out/`) && !o.object.includes('..') && o.object.length <= 300 && isInt(o.bytes, 0, 1e12);
}

function trackOk(o: Record<string, unknown>): boolean {
  return typeof o.user_id === 'string' && UUID_RE.test(o.user_id) && typeof o.device_id === 'string' && DEVICE_ID_RE.test(o.device_id);
}

/** The combine job's outputs, kept to what the call line needs; null when any is malformed or outside this recording's own
 *  output folder. */
export function cleanOutputs(rec: string, outputs: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(outputs) || outputs.length === 0 || outputs.length > 100) return null;
  const rows: Array<Record<string, unknown>> = [];
  for (const o of outputs as Array<Record<string, unknown>>) {
    if (!outputOk(rec, o)) return null;
    const row: Record<string, unknown> = { kind: o.kind, object: o.object, bytes: o.bytes };
    if (o.kind === 'track') {
      if (!trackOk(o)) return null;
      row.user_id = o.user_id;
      row.device_id = o.device_id;
      if (typeof o.label === 'string' && o.label.length <= 40) row.label = o.label;
    }
    rows.push(row);
  }
  return rows;
}
