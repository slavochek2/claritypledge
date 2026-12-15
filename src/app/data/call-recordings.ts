/**
 * @file call-recordings.ts
 * @description P1799: studio recordings of calls, as the client sees them. Every call here goes to a database function
 * (migrations 2026120*_p1799_*) or to the call-recording edge function; nothing reads the tables directly except under
 * their row-level security. The database decides who may do what (auth.uid()); these are typed wrappers only.
 *
 * No generated Database types exist in this repo, so the row shapes are written out here and kept beside the functions
 * they come from. src/tests/p1799-call-recordings-data.test.ts pins the function and argument names to the migrations.
 */
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { throwDbError } from './db-error-logger';
import type { SegmentTrack } from '@/lib/recording/segment-store';

export type Container = 'webm' | 'mp4';

/** The running recording of a chat's call, if any (get_call_recording_live). */
export interface LiveRecording {
  recordingId: string;
  startedBy: string;
  starterName: string;
  startedAt: string;
  /** This person already has a recording device in it. */
  iRecord: boolean;
}

export type StartResult =
  | { ok: true; created: boolean; recordingId: string }
  | { ok: false; reason: 'not_in_call' | string };

export type JoinResult =
  | { ok: true; nextAvSpan: number; nextAudioSpan: number }
  | { ok: false; reason: 'not_running' | 'too_many_devices' | string };

export type StopResult =
  | { ok: true; already: boolean; discarded: boolean }
  | { ok: false; reason: 'not_found' | 'not_present' | string };

export type FinishResult = { ok: true } | { ok: false; reason: 'invalid' | 'gone' | 'no_device' | string };

export interface FinishSpan {
  track: SegmentTrack;
  span: number;
  segments: number;
  started_server_ms: number | null;
}

export type CombineState = 'waiting' | 'running' | 'done' | 'failed' | 'discarded';

export interface RecordingOutput {
  kind: 'combined' | 'track';
  bytes: number;
  index: number;
  user_id?: string;
  device_id?: string;
  label?: string;
}

/** A recording listed on the chat's call line (get_call_recordings). */
export interface CallRecordingListing {
  recordingId: string;
  callId: string;
  startedAt: string;
  stoppedAt: string | null;
  combineState: CombineState;
  devicesTotal: number;
  devicesFinished: number;
  outputs: RecordingOutput[];
  canDelete: boolean;
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throwDbError(name, error, `${name} failed`);
  return data as T;
}

/** The database server's clock, epoch ms (§9). */
export function recordingServerNow(): Promise<number> {
  return rpc<number | string>('recording_server_now', {}).then(Number);
}

export async function getLiveRecording(conversationId: string): Promise<LiveRecording | null> {
  const rows = await rpc<Array<{ recording_id: string; started_by: string; starter_name: string | null; started_at: string; i_record: boolean }> | null>(
    'get_call_recording_live', { p_conversation: conversationId });
  const r = rows?.[0];
  return r ? { recordingId: r.recording_id, startedBy: r.started_by, starterName: r.starter_name ?? '', startedAt: r.started_at, iRecord: !!r.i_record } : null;
}

export async function startRecording(conversationId: string): Promise<StartResult> {
  const d = await rpc<{ ok: boolean; created?: boolean; recording_id?: string; reason?: string }>(
    'call_recording_start', { p_conversation: conversationId });
  return d.ok && d.recording_id ? { ok: true, created: !!d.created, recordingId: d.recording_id } : { ok: false, reason: d.reason ?? 'unknown' };
}

export async function joinRecording(recordingId: string, deviceId: string, label: string, container: Container): Promise<JoinResult> {
  const d = await rpc<{ ok: boolean; next_av_span?: number; next_audio_span?: number; reason?: string }>(
    'call_recording_join', { p_recording: recordingId, p_device: deviceId, p_label: label, p_container: container });
  return d.ok ? { ok: true, nextAvSpan: d.next_av_span ?? 0, nextAudioSpan: d.next_audio_span ?? 0 } : { ok: false, reason: d.reason ?? 'unknown' };
}

/** Records that a span began; false when the recording is no longer running for this person. */
export function startSpan(recordingId: string, deviceId: string, track: SegmentTrack, span: number, startedServerMs: number | null): Promise<boolean> {
  return rpc<boolean>('call_recording_span_start', {
    p_recording: recordingId, p_device: deviceId, p_track: track, p_span: span, p_started_server_ms: startedServerMs,
  }).then(Boolean);
}

/** This person is in the call while it records (phones included); false once it stopped. */
export function markPresent(recordingId: string, onPhone: boolean): Promise<boolean> {
  return rpc<boolean>('call_recording_present', { p_recording: recordingId, p_on_phone: onPhone }).then(Boolean);
}

export async function stopRecording(recordingId: string): Promise<StopResult> {
  const d = await rpc<{ ok: boolean; already?: boolean; discarded?: boolean; reason?: string }>('call_recording_stop', { p_recording: recordingId });
  return d.ok ? { ok: true, already: !!d.already, discarded: !!d.discarded } : { ok: false, reason: d.reason ?? 'unknown' };
}

export function deleteRecording(recordingId: string): Promise<boolean> {
  return rpc<boolean>('call_recording_delete', { p_recording: recordingId }).then(Boolean);
}

/** The person this browser is signed in as now (from the stored session, no request), or null. */
export async function signedInUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

export async function reportFinish(recordingId: string, deviceId: string, spans: FinishSpan[]): Promise<FinishResult> {
  const d = await rpc<{ ok: boolean; reason?: string }>('call_recording_report_finish', {
    p_recording: recordingId, p_device: deviceId, p_spans: spans,
  });
  return d.ok ? { ok: true } : { ok: false, reason: d.reason ?? 'unknown' };
}

export async function listCallRecordings(conversationId: string): Promise<CallRecordingListing[]> {
  const rows = await rpc<Array<{
    recording_id: string; call_id: string; started_at: string; stopped_at: string | null; combine_state: CombineState;
    devices_total: number; devices_finished: number; outputs: RecordingOutput[] | null; can_delete: boolean;
  }> | null>('get_call_recordings', { p_conversation: conversationId });
  return (rows ?? []).map((r) => ({
    recordingId: r.recording_id, callId: r.call_id, startedAt: r.started_at, stoppedAt: r.stopped_at,
    combineState: r.combine_state, devicesTotal: Number(r.devices_total), devicesFinished: Number(r.devices_finished),
    outputs: Array.isArray(r.outputs) ? r.outputs : [], canDelete: !!r.can_delete,
  }));
}

/**
 * P1853: how long ago the server began joining each of these recordings, in ms by the server's clock, so a wrong computer
 * clock does not matter. Null when it could not be read: nothing is logged, the row only leaves out its bar.
 */
export async function readJoinAges(recordingIds: string[]): Promise<Map<string, number> | null> {
  try {
    const [rows, clock] = await Promise.all([
      supabase.from('call_recordings').select('id, combined_at').in('id', recordingIds),
      supabase.rpc('recording_server_now', {}),
    ]);
    const now = Number(clock.data);
    if (rows.error || clock.error || !now) return null;
    const started = (rows.data ?? []).filter((r): r is { id: string; combined_at: string } => !!r.combined_at);
    return new Map(started.map((r) => [r.id, Math.max(0, now - Date.parse(r.combined_at))]));
  } catch {
    return null;
  }
}

/**
 * Why the signer refused: 'gone' tells the device to delete its local copy (§7); 'exists' that the segment is already in
 * the bucket, so the copy goes as sent; 'not_yours' and the rest do not.
 */
export class RecordingSignError extends Error {
  constructor(readonly kind: 'gone' | 'exists' | 'not_yours' | 'bad_request' | 'unauthorized' | 'unavailable', readonly status: number) {
    super(`recording signer refused: ${kind} (${status})`);
  }
}

async function signer<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('call-recording', { body });
  if (!error) return data as T;
  // FunctionsHttpError: the Response is error.context itself (P683 KDD).
  const status = error instanceof FunctionsHttpError && error.context instanceof Response ? error.context.status : 0;
  const kind = status === 410 ? 'gone' : status === 409 ? 'exists' : status === 403 ? 'not_yours' : status === 400 ? 'bad_request' : status === 401 ? 'unauthorized' : 'unavailable';
  throw new RecordingSignError(kind, status);
}

export interface UploadGrant {
  uploadUrl: string;
  object: string;
}

/** A resumable upload session for one segment of this person's own device (spec §8). */
export async function signSegmentUpload(args: {
  recordingId: string; deviceId: string; track: SegmentTrack; span: number; seq: number; contentType: string;
  arrivedServerMs: number | null; bytes: number;
}): Promise<UploadGrant> {
  const d = await signer<{ upload_url: string; object: string }>({
    mode: 'sign-upload', recording_id: args.recordingId, device_id: args.deviceId, track: args.track, span: args.span,
    seq: args.seq, content_type: args.contentType, arrived_server_ms: args.arrivedServerMs, bytes: args.bytes,
  });
  return { uploadUrl: d.upload_url, object: d.object };
}

/** A download link valid six hours; pressing Download again signs a new one (spec §8). */
export async function signRecordingDownload(recordingId: string, index: number, fileName: string): Promise<string> {
  const d = await signer<{ url: string }>({ mode: 'sign-download', recording_id: recordingId, index, file_name: fileName });
  return d.url;
}
