import { t } from '@lingui/core/macro';
import type { NavigateFunction } from 'react-router-dom';
import { loadPointsService } from '@/app/data/load-on-demand';
import { fromAuthGatePosition, parseAuthGateIntent } from '@/lib/auth-gate-utils';
import { analytics } from '@/lib/mixpanel';
import { isSafeRedirectPath } from './redirect-allowlist';

/**
 * P458: the callback's last step for someone who chose a position before signing in: save it and open the page they came
 * from. P1923: without `startedHere` nothing is saved and the same page opens. Returns whether it navigated.
 * If the position was already batch-restored, setPosition upserts, so there is no duplicate.
 */
export async function finishSetPosition({ urlParams, userId, startedHere, registrationSource, navigate, setStatus }: {
  urlParams: URLSearchParams;
  userId: string;
  startedHere: boolean;
  registrationSource: string;
  navigate: NavigateFunction;
  setStatus: (status: string) => void;
}): Promise<boolean> {
  const intent = parseAuthGateIntent(urlParams);
  if (intent?.action !== 'set-position') return false;
  const pointPage = `/point/${intent.pointId}`;
  // Validate redirect against allowlist before navigating
  const page = isSafeRedirectPath(intent.redirect) ? intent.redirect : pointPage;
  if (!startedHere) {
    navigate(page, { replace: true });
    return true;
  }
  setStatus(t`Saving your position...`);
  try {
    await (await loadPointsService()).setPosition(intent.pointId, userId, fromAuthGatePosition(intent.position));
    analytics.track('position_auto_saved', { point_id: intent.pointId, position: intent.position, registration_source: registrationSource });
    analytics.track('auth_gate_completed', { context: 'set-position', redirect_path: intent.redirect });
    navigate(page, { replace: true });
  } catch (error) {
    console.error('❌ Position auto-save failed:', error);
    // Explicit fallback: navigate to the point page so user can click again
    navigate(pointPage, { replace: true });
  }
  return true;
}
