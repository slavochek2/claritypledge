import { useState } from 'react';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';

type LiveView = 'start' | 'waiting' | 'live';
const LIVE_ACTIONS = ['join-session', 'new-session', 'share-link'] as const;

/**
 * The /live page's view state, plus the P1830 offscreen check for it. Each view is its own screen,
 * so the start view's one-per-load report does not use up the waiting room's. The route is one of
 * the two literal patterns App.tsx registers for this page, chosen by whether the page was opened
 * with a code, never the live path. Marked buttons exist on the start and waiting views only.
 */
export function useLiveViewState(joinViaLink: boolean) {
  const state = useState<LiveView>('start');
  const view = state[0];
  usePrimaryActionWatch(`live-practice-${view}`, joinViaLink ? '/live/:code' : '/live', LIVE_ACTIONS, view !== 'live');
  return state;
}
