/**
 * @file offline-strip-episodes.ts
 * @description P1677: one analytics event per offline-strip EPISODE, the span from the strip
 * appearing until it leaves the screen. Measurement only: nothing here changes what the strip
 * shows or when.
 *
 * The episode follows the strip's STATE, never its text (the saved-copy text changes age every
 * minute). Routes are reduced to a known top-level segment, never sent raw.
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { analytics } from '@/lib/mixpanel';
import { networkFailureCount } from '@/lib/network-outcome';
import { reduceRoute } from '@/lib/reduce-route';
import { lastProbeFailureKind } from '@/lib/supabase-probe';
import { STRIP_OFFLINE_TEXT, STRIP_SLOW_TEXT } from '@/app/contexts/offline-status-context';

export { KNOWN_TOP_LEVEL_SEGMENTS, reduceRoute } from '@/lib/reduce-route';
export const STRIP_EPISODE_EVENT = 'offline_strip_episode';
/** At most this many episodes are sent per document load (module-level, so navigation keeps it). */
export const MAX_EPISODES_PER_LOAD = 5;

export type StripState = 'slow' | 'offline_cached' | 'offline';
/**
 * P1848: why the strip said what it said last. `deadline` means it said "offline" though nothing failed and no probe
 * went unanswered: a false "offline", which must not happen.
 */
export type EpisodeCause = 'slow' | 'browser_offline' | 'probe_failed' | 'probe_silent' | 'request_failed' | 'deadline';
export type EpisodeEnd = 'cleared' | 'unmount';

/** Strip text to state. The saved-copy age part is never compared. */
export function stripStateFromText(text: string | null): StripState | null {
  if (!text) return null;
  if (text === STRIP_SLOW_TEXT) return 'slow'; // i18n-ignore: the same message on both sides, in one language
  if (text === STRIP_OFFLINE_TEXT) return 'offline'; // i18n-ignore: the same message on both sides, in one language
  // The strip says one of three things, and this one's words hold an age.
  return 'offline_cached';
}

const isOnline = () => (typeof navigator !== 'undefined' ? navigator.onLine : true);
const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

function causeOf(state: StripState, failuresBefore: number): EpisodeCause {
  if (state === 'slow') return 'slow';
  if (!isOnline()) return 'browser_offline';
  const probe = lastProbeFailureKind();
  if (probe) return probe === 'failed' ? 'probe_failed' : 'probe_silent';
  return networkFailureCount() > failuresBefore ? 'request_failed' : 'deadline';
}

type EpisodeProps = Record<string, string | number | boolean>;

let sentThisLoad = 0;
/** Events that ended while the tab was hidden; sent when it is next visible (metered-services rule 3). */
let hiddenQueue: EpisodeProps[] = [];
let visibilityListenerAdded = false;

/** Test-only. */
export function _resetEpisodeCountForTesting(): void {
  sentThisLoad = 0;
  hiddenQueue = [];
}

interface Episode {
  firstState: StripState;
  lastState: StripState;
  startedAt: number;
  startRoute: string;
  cause: EpisodeCause;
  onlineAtStart: boolean;
  /** Time on screen while the tab was visible: finished stretches, plus the one running since `visibleSince`. */
  visibleMs: number;
  visibleSince: number | null;
}

function trackVisibility(episode: Episode): void {
  const now = Date.now();
  if (episode.visibleSince !== null) episode.visibleMs += now - episode.visibleSince;
  episode.visibleSince = isVisible() ? now : null;
}

/** Called by OfflineStrip before its early return, with the strip's current text. */
export function useOfflineStripEpisode(text: string | null): void {
  const state = stripStateFromText(text);
  const route = reduceRoute(useLocation().pathname);
  const episode = useRef<Episode | null>(null);
  const routeRef = useRef(route);
  /** Failed requests counted when the strip was last hidden: later ones belong to the next episode. */
  const failuresBefore = useRef(0);

  useEffect(() => {
    routeRef.current = route;
  });

  useEffect(() => {
    const current = episode.current;
    if (state && !current) {
      const now = Date.now();
      episode.current = {
        firstState: state,
        lastState: state,
        startedAt: now,
        startRoute: routeRef.current,
        cause: causeOf(state, failuresBefore.current),
        onlineAtStart: isOnline(),
        visibleMs: 0,
        visibleSince: isVisible() ? now : null,
      };
    } else if (state && current) {
      current.lastState = state;
      current.cause = causeOf(state, failuresBefore.current);
    } else if (!state && current) {
      episode.current = null;
      failuresBefore.current = networkFailureCount();
      sendEpisode(current, 'cleared', routeRef.current);
    }
  }, [state]);

  useEffect(() => {
    const onVisibility = () => {
      if (episode.current) trackVisibility(episode.current);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(
    () => () => {
      const current = episode.current;
      if (!current) return;
      episode.current = null;
      sendEpisode(current, 'unmount', routeRef.current);
    },
    [],
  );
}

function flushWhenVisible(): void {
  if (document.visibilityState !== 'visible') return;
  const queued = hiddenQueue;
  hiddenQueue = [];
  for (const props of queued) analytics.track(STRIP_EPISODE_EVENT, props);
}

function sendEpisode(episode: Episode, endedBy: EpisodeEnd, endRoute: string): void {
  if (sentThisLoad >= MAX_EPISODES_PER_LOAD) return;
  sentThisLoad += 1;
  trackVisibility(episode);
  const props: EpisodeProps = {
    first_state: episode.firstState,
    last_state: episode.lastState,
    duration_ms: Date.now() - episode.startedAt,
    visible_ms: episode.visibleMs,
    cause: episode.cause,
    ended_by: endedBy,
    start_route: episode.startRoute,
    end_route: endRoute,
    navigator_online: isOnline(),
    navigator_online_start: episode.onlineAtStart,
  };
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    hiddenQueue.push(props);
    if (!visibilityListenerAdded) {
      visibilityListenerAdded = true;
      document.addEventListener('visibilitychange', flushWhenVisible);
    }
    return;
  }
  analytics.track(STRIP_EPISODE_EVENT, props);
}
