/**
 * @file calibration-service-real.ts
 * @description P117: Real Supabase calibration service implementation
 */

import type {
  CalibrationService,
  RecordVerificationInput,
} from './calibration-service.interface';
import type {
  CalibrationStats,
  CalibrationResult,
  StoryVerification,
  StoryVerificationWithProfiles,
} from '@/app/types';
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { logDbError } from './db-error-logger';
import { earCountOf } from './ear-count';

// Re-export constant
export { REQUIRED_SESSIONS } from './calibration-service.interface';

// Debug logging - only in development
const DEBUG = import.meta.env.DEV;
const log = (...args: unknown[]) =>
  // eslint-disable-next-line no-console -- gated by DEBUG (import.meta.env.DEV); dev-only diagnostic (P1200)
  DEBUG && console.log('[calibration-service-real]', ...args);

// Database row type for verifications with joined profiles
interface DbVerificationWithProfiles {
  id: string;
  story_id: string | null;
  version_id: string | null;
  session_id: string | null;
  speaker_id: string | null;
  listener_id: string | null;
  speaker_rating: number | null;
  listener_rating: number;
  accuracy_achieved: boolean | null;
  created_at: string;
  speaker: {
    name: string | null;
    slug: string | null;
  } | null;
  listener: {
    name: string | null;
    slug: string | null;
  } | null;
}

/**
 * Transform database row to StoryVerification type
 */
function mapVerificationFromDb(row: {
  id: string;
  story_id: string | null;
  version_id: string | null;
  session_id: string | null;
  speaker_id: string | null;
  listener_id: string | null;
  speaker_rating: number | null;
  listener_rating: number;
  accuracy_achieved: boolean | null;
  created_at: string;
  source?: string | null;
  verified?: boolean | null;
  sort_order?: number | null;
}): StoryVerification {
  return {
    id: row.id,
    storyId: row.story_id ?? undefined,
    versionId: row.version_id ?? undefined,
    sessionId: row.session_id ?? undefined,
    speakerId: row.speaker_id,
    listenerId: row.listener_id,
    speakerRating: row.speaker_rating,
    listenerRating: row.listener_rating,
    accuracyAchieved: row.accuracy_achieved,
    createdAt: row.created_at,
    source: row.source ?? 'live',
    verified: row.verified ?? true,
    sortOrder: row.sort_order ?? null,
  };
}

/**
 * Transform database row to StoryVerificationWithProfiles type
 */
function mapVerificationWithProfilesFromDb(
  row: DbVerificationWithProfiles
): StoryVerificationWithProfiles {
  return {
    id: row.id,
    storyId: row.story_id,
    versionId: row.version_id,
    sessionId: row.session_id ?? undefined,
    speakerId: row.speaker_id,
    listenerId: row.listener_id,
    speakerRating: row.speaker_rating,
    listenerRating: row.listener_rating,
    accuracyAchieved: row.accuracy_achieved,
    createdAt: row.created_at,
    speakerName: row.speaker?.name ?? 'Unknown',
    speakerSlug: row.speaker?.slug ?? '',
    listenerName: row.listener?.name ?? 'Unknown',
    listenerSlug: row.listener?.slug ?? '',
  };
}

const SESSIONS_THRESHOLD = 5; // Match REQUIRED_SESSIONS

export const realCalibrationService: CalibrationService = {
  // ============================================================================
  // CALIBRATION STATS
  // ============================================================================

  async getCalibration(userId: string): Promise<CalibrationResult> {
    log(' getCalibration:', userId);

    // Get profile with cached counts
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('ears_count, verification_session_count')
      .eq('id', userId)
      .single();

    if (profileError || !profile) {
      logDbError('getCalibration', profileError);
      return {
        status: 'insufficient',
        sessionsCompleted: 0,
        sessionsRequired: SESSIONS_THRESHOLD,
      };
    }

    // The server computes the score, so every visitor sees the owner's score (P1798 D3).
    const { data: rpcRows, error: rpcError } = await supabase.rpc('get_profile_calibration', {
      p_profile_id: userId,
    });
    const agg = Array.isArray(rpcRows) ? rpcRows[0] : null;

    if (rpcError || !agg) {
      logDbError('getCalibration.rpc', rpcError);
      return {
        status: 'insufficient',
        sessionsCompleted: 0,
        sessionsRequired: SESSIONS_THRESHOLD,
      };
    }

    // Gate on listener-specific count — verification_session_count counts both roles
    const listenerCount = agg.listener_count;
    if (listenerCount < SESSIONS_THRESHOLD) {
      return {
        status: 'insufficient',
        sessionsCompleted: listenerCount,
        sessionsRequired: SESSIONS_THRESHOLD,
      };
    }

    const listenerCalibrationAvg: number | null = agg.listener_partner_avg;
    const listenerSelfRatingAvg: number | null = agg.listener_self_avg;
    const calibrationGap =
      listenerSelfRatingAvg !== null && listenerCalibrationAvg !== null
        ? listenerSelfRatingAvg - listenerCalibrationAvg
        : null;
    const speakerCalibrationAvg: number | null = agg.speaker_given_avg;
    const speakerListenerSelfRatingAvg: number | null = agg.speaker_partner_self_avg;

    const calibration: CalibrationStats = {
      earsCount: earCountOf(profile),
      listenerSessionCount: listenerCount,
      // NULL unless the caller owns the profile: the Speaker numbers go to the owner only (P1798).
      speakerSessionCount: agg.speaker_count ?? 0,
      listenerCalibrationAvg,
      listenerSelfRatingAvg,
      speakerCalibrationAvg,
      speakerListenerSelfRatingAvg,
      calibrationGap,
    };

    return {
      status: 'sufficient',
      sessionsCompleted: listenerCount,
      sessionsRequired: SESSIONS_THRESHOLD,
      calibration,
    };
  },

  async getEarsCount(userId: string): Promise<number> {
    log(' getEarsCount:', userId);

    const { data, error } = await supabase
      .from('profiles')
      .select('ears_count')
      .eq('id', userId)
      .single();

    if (error || !data) {
      logDbError('getEarsCount', error);
      return 0;
    }

    return earCountOf(data);
  },

  async getSessionCount(userId: string): Promise<number> {
    log(' getSessionCount:', userId);

    const { data, error } = await supabase
      .from('profiles')
      .select('verification_session_count')
      .eq('id', userId)
      .single();

    if (error || !data) {
      logDbError('getSessionCount', error);
      return 0;
    }

    return data.verification_session_count ?? 0;
  },

  // ============================================================================
  // VERIFICATIONS
  // ============================================================================

  async recordVerification(
    input: RecordVerificationInput
  ): Promise<StoryVerification | null> {
    log(' recordVerification:', input);

    const { data, error } = await supabase
      .from('story_verifications')
      .insert({
        story_id: input.storyId ?? null,
        version_id: input.versionId ?? null,
        session_id: input.sessionId ?? null,
        speaker_id: input.speakerId,
        listener_id: input.listenerId,
        speaker_rating: input.speakerRating,
        listener_rating: input.listenerRating,
      })
      .select('*')
      .single();
    clearListReturnCache(); // P1364: an own write to a cached table — Back must not serve the pre-write list (understoodCount)

    if (error || !data) {
      logDbError('recordVerification', error);
      return null;
    }

    return mapVerificationFromDb(data);
  },

  async getStoryVerifications(storyId: string): Promise<StoryVerificationWithProfiles[]> {
    log(' getStoryVerifications:', storyId);

    const { data, error } = await supabase
      .from('story_verifications')
      .select(
        `
        *,
        speaker:profiles!story_verifications_speaker_id_fkey (
          name,
          slug
        ),
        listener:profiles!story_verifications_listener_id_fkey (
          name,
          slug
        )
      `
      )
      .eq('story_id', storyId)
      .order('created_at', { ascending: false });

    if (error || !data) {
      logDbError('getStoryVerifications', error);
      return [];
    }

    return (data as DbVerificationWithProfiles[]).map(mapVerificationWithProfilesFromDb);
  },

  async getListenerVerificationHistory(
    userId: string
  ): Promise<StoryVerificationWithProfiles[]> {
    log(' getListenerVerificationHistory:', userId);

    const { data, error } = await supabase
      .from('story_verifications')
      .select(
        `
        *,
        speaker:profiles!story_verifications_speaker_id_fkey (
          name,
          slug
        ),
        listener:profiles!story_verifications_listener_id_fkey (
          name,
          slug
        )
      `
      )
      .eq('listener_id', userId)
      .order('created_at', { ascending: false });

    if (error || !data) {
      logDbError('getListenerVerificationHistory', error);
      return [];
    }

    return (data as DbVerificationWithProfiles[]).map(mapVerificationWithProfilesFromDb);
  },

  async getSpeakerVerificationHistory(
    userId: string
  ): Promise<StoryVerificationWithProfiles[]> {
    log(' getSpeakerVerificationHistory:', userId);

    const { data, error } = await supabase
      .from('story_verifications')
      .select(
        `
        *,
        speaker:profiles!story_verifications_speaker_id_fkey (
          name,
          slug
        ),
        listener:profiles!story_verifications_listener_id_fkey (
          name,
          slug
        )
      `
      )
      .eq('speaker_id', userId)
      .order('created_at', { ascending: false });

    if (error || !data) {
      logDbError('getSpeakerVerificationHistory', error);
      return [];
    }

    return (data as DbVerificationWithProfiles[]).map(mapVerificationWithProfilesFromDb);
  },
};
