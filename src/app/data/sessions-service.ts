/**
 * @file sessions-service.ts
 * @description P405: Fetches session history for a user.
 * P495: Adds transcription job status and is_private via LEFT JOIN.
 * P813: Returns ALL sessions (no completed-round filter). Session History is a
 * journal of "what happened", not a curated list of "what counted" — abandoned
 * sessions are rendered de-emphasized in the UI rather than hidden.
 */
import { t } from '@lingui/core/macro';
import { supabase } from '@/lib/supabase';
import type { SessionHistoryItem, TranscriptionJobStatus } from '@/app/types';
import { getMyRoomStates, type RoomStateInfo, type TranscriptionState } from './room-transcription-state';

export interface SessionSummary {
  id: string;
  partnerName: string;
  roundCount: number;
  date: string;
  sessionHistory: SessionHistoryItem[];
  isPrivate: boolean;
  transcriptStatus: TranscriptionJobStatus;
  /**
   * P1307 Decision 4: set when this session is a person's seat in a transcribe room. Its
   * transcript is the ROOM's one transcript, read by reference (member-scoped, P1207) — never
   * the per-session `session_transcripts` row, which a room session never has.
   */
  roomId: string | null;
  /** P1604: for a room session, where its transcript is (processing | ready | failed | none); "none" for any other session. */
  transcriptionState: TranscriptionState;
  /** P1604: the chat the room belongs to, as the caller sees it; null for a plain room and any other session. */
  chatName: string | null;
}

interface SessionRow {
  id: string;
  creator_profile_id: string | null;
  joiner_profile_id: string | null;
  creator_name: string | null;
  joiner_name: string | null;
  created_at: string;
  is_private: boolean | null;
  live_state: {
    sessionHistory?: Array<{ skipped?: boolean; [key: string]: unknown }>;
  } | null;
  transcription_jobs: Array<{ status: string; created_at: string }> | null;
}

function mapSessionFromDb(
  row: SessionRow,
  profileId: string,
  roomBySession: ReadonlyMap<string, string> = new Map(),
  roomInfo: ReadonlyMap<string, RoomStateInfo> = new Map(),
): SessionSummary {
  const isCreator = row.creator_profile_id === profileId;
  const partnerName = isCreator
    ? (row.joiner_name ?? row.creator_name ?? t`Unknown`)
    : (row.creator_name ?? t`Unknown`);
  const history = row.live_state?.sessionHistory ?? [];
  const roundCount = history.filter((r) => !r.skipped).length;

  // P813: pick the genuinely latest job by created_at. PostgREST does not
  // guarantee embedded-resource ordering, and a retry inserts an additional job
  // row — so an unordered jobs[0] is arbitrary and can flip the abandoned-vs-
  // substantive styling between loads.
  const jobs = (row.transcription_jobs ?? []).slice().sort(
    (a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''),
  );
  const latestJobStatus = (jobs.length > 0 ? jobs[0].status : null) as TranscriptionJobStatus;
  const roomId = roomBySession.get(row.id) ?? null;

  return {
    id: row.id,
    partnerName,
    roundCount,
    date: row.created_at,
    sessionHistory: history as SessionHistoryItem[],
    isPrivate: row.is_private ?? false,
    // A room session always has something to read: the live rows until the whole-recording
    // pass completes, the saved transcript after. It never carries a per-session batch job,
    // so the /live retry path must not be offered for it.
    transcriptStatus: roomId ? 'completed' : latestJobStatus,
    roomId,
    transcriptionState: (roomId && roomInfo.get(roomId)?.state) || 'none',
    chatName: (roomId && roomInfo.get(roomId)?.chatName) || null,
  };
}

/**
 * P1307 Decision 4: this person's room seats, as session id → room id. Reads the caller's own
 * member rows, which the roster policy already lets a member see; a failure degrades to "no
 * room sessions" (the list still loads) rather than failing the whole history.
 */
async function getRoomSeatsBySession(profileId: string): Promise<Map<string, string>> {
  try {
    const { data, error } = await supabase
      .from('transcribe_room_members')
      .select('session_id, room_id')
      .eq('profile_id', profileId);
    if (error) throw error;
    return new Map((data ?? []).map((m) => [m.session_id as string, m.room_id as string]));
  } catch (err) {
    // Degrade, never fail the history: without this read, room sessions simply show no
    // transcript row, which is what they showed before P1307.
    console.error('[sessions-service] Failed to read room seats:', err);
    return new Map();
  }
}

export async function getUserSessions(profileId: string): Promise<SessionSummary[]> {
  const [{ data, error }, roomBySession] = await Promise.all([
    supabase
      .from('clarity_sessions')
      .select('id, creator_profile_id, joiner_profile_id, creator_name, joiner_name, created_at, is_private, live_state, transcription_jobs(status, created_at)')
      .or(`creator_profile_id.eq.${profileId},joiner_profile_id.eq.${profileId}`)
      .order('created_at', { ascending: false }),
    getRoomSeatsBySession(profileId),
  ]);

  // P813: surface fetch failures instead of returning []. With the filter gone,
  // an empty array means "this user has no sessions" — masking an error as []
  // would render the onboarding empty state on a failed load (a journal that
  // lies). Throw so the page shows its ErrorState + retry instead.
  if (error) {
    console.error('[sessions-service] Failed to fetch sessions:', error);
    throw new Error(`Failed to fetch sessions: ${error.message}`);
  }
  if (!data) {
    throw new Error('[sessions-service] No data returned for getUserSessions');
  }

  // P813: no filter — every session the user participated in is returned.
  // Abandoned sessions (0 completed rounds AND no completed transcript) are
  // rendered de-emphasized in the UI rather than hidden, so the history reads
  // as a journal of what happened, not a curated highlight reel.
  const roomInfo = await getMyRoomStates([...new Set(roomBySession.values())]);
  return (data as unknown as SessionRow[])
    .map((row) => mapSessionFromDb(row, profileId, roomBySession, roomInfo));
}
