import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { maxOutputTokens } from '../_shared/gemini-transcribe.ts';
import { activeRoomsQuery } from './active-rooms.ts';
import { planChargeAllowed } from './plan-charge.ts';
import { handleTranscribeSlice, ROOM_MAX_DURATION_MINUTES } from './handler.ts';
import { readTranscriptAnswer } from './piece-ledger.ts';
import { MAX_SLICE_DURATION_MS, parseWavHeader } from './validate.ts';

// ── Entry point ──────────────────────────────────────────────────────────────
// P1236 Decision 2: the live transcription path is an edge function, not the GCS
// signed-URL route. The client POSTs one 5-second WAV slice with its Supabase user JWT;
// this function authenticates it, resolves the caller's membership AND consent with the
// service role, calls Gemini, de-duplicates the lead-in overlap against that member's own
// previous message, and inserts ONE row with a member_id it derived itself.
//
// The audio never reaches a client-named member, and the client never names one. That is
// strictly stronger than enqueue-transcription's "the task body carries job_id ONLY"
// precedent the Security Review pointed at.
//
// Everything testable lives in handler.ts / validate.ts / dedup.ts; this file is env,
// clients and the one external call.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// Decision 8: the BATCH project key (P1162 split prod-interactive from batch precisely so
// a background workload cannot fuse the user-facing one). A runaway room must not take
// /chat and banner generation down with it.
//
// A DISTINCT VARIABLE NAME, and this is load-bearing rather than tidy. Supabase edge
// function secrets are scoped to the PROJECT, not to a function: prod's `GEMINI_API_KEY`
// is already the prod-interactive key (EUR 50 cap) that generate-banner and
// generate-event-banner read. Reading that same name here would silently put every live
// transcription slice on the user-facing fuse — the exact coupling P1162 created two
// projects to prevent — and nothing would report it until a runaway room took banner
// generation down with it. The separation only exists if the name differs.
//
// Registered per P834 in .private/docs/edge-function-secrets.md;
// scripts/check-edge-function-secrets.sh fails any deploy whose target project is missing it.
const GEMINI_API_KEY = Deno.env.get('GEMINI_BATCH_API_KEY') ?? '';

const GEMINI_MODEL = 'gemini-3.5-transcribe';
const GEMINI_ENDPOINT =
  `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

/**
 * Decision 8 asked for a fixed system instruction with zero interpolated variables. This
 * model does not take one AT ALL — `gemini-3.5-transcribe` rejects `systemInstruction` with
 * HTTP 400 `"Developer instruction is not enabled for this model"`. Measured against the
 * live API 2026-09-08, after every slice from a real phone came back a 502.
 *
 * So the request is **audio and an output limit (P1907), nothing else**. That satisfies Decision 8 more strongly than
 * the instruction ever did: there is no prompt for a participant's speech to be interpolated
 * into, because there is no prompt. `display_name`, prior `transcribe_messages.text` and
 * `transcribe_rooms.code` remain N/A by construction rather than by discipline.
 *
 * An instruction as a leading text PART also returns 200, and was rejected: it puts
 * instruction text in the same content stream as untrusted participant audio for no measured
 * benefit — both shapes returned the identical transcript on the same 5-second sample.
 */

function toBase64(bytes: Uint8Array): string {
  // Chunked: String.fromCharCode(...bytes) on ~160 KB blows the argument limit.
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

Deno.serve((req: Request) =>
  handleTranscribeSlice(req, {
    corsHeaders: buildCorsHeaders(req),
    envReady: !!(SUPABASE_URL && SUPABASE_ANON_KEY && SUPABASE_SERVICE_ROLE_KEY && GEMINI_API_KEY),
    now: () => new Date(),

    getUserId: async (token) => {
      const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { data: { user }, error } = await anonClient.auth.getUser(token);
      return error || !user ? null : user.id;
    },

    getMembership: async (roomId, userId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data: member, error: memberError } = await serviceClient
        .from('transcribe_room_members')
        .select('id, consent_given_at, slice_count, joined_at, capture_ended_at')
        .eq('room_id', roomId)
        .eq('profile_id', userId)
        .maybeSingle();
      if (memberError || !member) return null;
      const { data: room, error: roomError } = await serviceClient
        .from('transcribe_rooms')
        .select('created_at, ended_at')
        .eq('id', roomId)
        .maybeSingle();
      if (roomError || !room) return null;
      return {
        memberId: member.id,
        roomCreatedAt: room.created_at,
        memberJoinedAt: member.joined_at,
        roomEndedAt: room.ended_at ?? null,
        captureEndedAt: member.capture_ended_at ?? null,
        consentGivenAt: member.consent_given_at ?? null,
        sliceCount: member.slice_count ?? 0,
      };
    },

    countActiveRooms: async (userId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      // Measured 2026-09-10 on test (P1236): one user held SEVEN abandoned, never-ended rooms
      // against a cap of 3, so every slice came back 429 and live transcription was dead for
      // that account. Counting on `ended_at IS NULL` alone counts rooms that ended in every
      // sense except the column.
      //
      // P1307: the count asks whether THIS MEMBER can still legitimately stream into a room —
      // the room not ended, their own capture not ended, and the room's 3 hours not passed.
      // P1604 rule 8: the cutoff reads the ROOM's created_at, the same source the handler's
      // per-slice cap reads, so the two agree by construction. (The sweep also ends abandoned
      // rooms, so the join is defence in depth, not the fix.)
      const cutoff = new Date(Date.now() - ROOM_MAX_DURATION_MINUTES * 60_000).toISOString();
      // The query lives in active-rooms.ts so an integration test runs this exact shape through the real PostgREST.
      const { count, error } = await activeRoomsQuery(serviceClient, userId, cutoff);
      // Fail CLOSED on a counting error: an unreadable count is not evidence of zero.
      if (error) return Number.MAX_SAFE_INTEGER;
      return count ?? 0;
    },

    getMovedTo: async (roomId, userId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data: next } = await serviceClient
        .from('transcribe_rooms').select('id, code').eq('continues_room_id', roomId).maybeSingle();
      if (!next) return null;
      const { data: seat } = await serviceClient
        .from('transcribe_room_members').select('id').eq('room_id', next.id).eq('profile_id', userId).maybeSingle();
      return seat ? { roomId: next.id, roomCode: next.code, memberId: seat.id } : null;
    },

    touchLastSeen: async (memberId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      // A separate write rather than a field on record_transcribe_slice: silent slices never
      // call that RPC, and they are exactly the ones the sweep needs to see.
      const { error } = await serviceClient
        .from('transcribe_room_members')
        // P1604 rule 5: a slice proves the device is not paused
        .update({ last_seen_at: new Date().toISOString(), paused_since: null })
        .eq('id', memberId);
      if (error) throw new Error(error.message);
    },

    // P1822: each slice's new audio (the handler's seconds: length less the 1 s lead-in), charged to the host's plan. Fail OPEN on any error.
    chargePlanSlice: async (roomId, seconds) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data, error } = await serviceClient.rpc('plan_transcribe_charge', { p_room: roomId, p_seconds: seconds });
      if (error) {
        console.error('[transcribe-slice] plan_transcribe_charge failed:', error.code ?? 'error');
        return { allowed: true };
      }
      return planChargeAllowed(data);
    },

    // P1861: the per-piece ledger. Upsert, so a retried piece never errors on the unique key.
    recordPiece: async (p) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { error } = await serviceClient.from('transcribe_live_pieces').upsert({
        member_id: p.memberId,
        run_id: p.runId,
        sequence: p.sequence,
        end_ms: p.endMs,
        audio_ms: p.audioMs,
        is_last: p.last,
        outcome: p.outcome,
        message_id: p.messageId,
        received_at: p.receivedAt,
        place: p.place, // P1908
      }, { onConflict: 'member_id,run_id,sequence', ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    },

    transcribe: async (audio) => {
      const durationMs = parseWavHeader(audio)?.durationMs ?? MAX_SLICE_DURATION_MS;
      const response = await fetch(GEMINI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          // The API's native audio content part — never base64 embedded into a text
          // prompt (Security Review, AI Prompt Security). No systemInstruction: see above.
          contents: [{ parts: [{ inlineData: { mimeType: 'audio/wav', data: toBase64(audio) } }] }],
          generationConfig: { maxOutputTokens: maxOutputTokens(durationMs) },
        }),
      });
      if (!response.ok) {
        throw new Error(`Gemini returned ${response.status}`);
      }
      const payload = await response.json();
      return readTranscriptAnswer(payload);
    },

    getPreviousText: async (memberId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      // Ordered on spoken_at, which is DB-assigned — served by the (member_id, spoken_at)
      // index this feature's migration adds.
      const { data, error } = await serviceClient
        .from('transcribe_messages')
        .select('text')
        .eq('member_id', memberId)
        .order('spoken_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error || !data) return null;
      return data.text ?? null;
    },

    // P1861: the line of one piece of a run (the one before the piece being stored).
    getPieceText: async (memberId, runId, sequence) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data: row, error } = await serviceClient.from('transcribe_live_pieces').select('message_id')
        .eq('member_id', memberId).eq('run_id', runId).eq('sequence', sequence).maybeSingle();
      if (error) throw new Error(error.message);
      if (!row?.message_id) return null;
      const { data: line, error: lineError } = await serviceClient.from('transcribe_messages').select('text').eq('id', row.message_id).maybeSingle();
      if (lineError) throw new Error(lineError.message);
      return line?.text ?? null;
    },

    insertMessage: async (roomId, memberId, text) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      // One RPC, one transaction: the message row and the slice counter move together or
      // not at all (Decision 6 ceiling 2). Two separate writes would let a failed insert
      // leave the counter advanced, or a failed bump leave the ceiling unenforced.
      // spoken_at is NOT passed — it is the column's own DEFAULT now().
      const { data, error } = await serviceClient.rpc('record_transcribe_slice', {
        p_room_id: roomId,
        p_member_id: memberId,
        p_text: text,
      });
      if (error) throw new Error(error.message);
      return typeof data === 'string' ? data : null;
    },

    getDestination: async (messageId) => {
      const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      const { data, error } = await serviceClient.rpc('transcribe_message_destination', { p_id: messageId });
      if (error) throw new Error(error.message);
      if (!data || typeof data !== 'object') return null;
      const d = data as { kind?: unknown; label?: unknown };
      if (d.kind !== 'round' && d.kind !== 'channel' && d.kind !== 'none') return null;
      return { kind: d.kind, label: typeof d.label === 'string' ? d.label : null };
    },
  }),
);
