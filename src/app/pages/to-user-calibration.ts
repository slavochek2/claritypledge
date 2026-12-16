import type { CalibrationResult } from "@/app/types";
import type { UserCalibration } from "@/app/components/profile/calibration-display";

/** Map real CalibrationResult → UserCalibration for display component.
 *  Sign convention: real service uses self-actual (positive=overconfident),
 *  display uses actual-self (negative=overconfident). Negate the gap. */
export function toUserCalibration(result: CalibrationResult): UserCalibration | null {
  if (result.status === 'insufficient' || !result.calibration) return null;
  const { calibrationGap, listenerSessionCount, speakerSessionCount, speakerCalibrationAvg, speakerListenerSelfRatingAvg } = result.calibration;

  const listenerGap = calibrationGap != null ? -calibrationGap : 0;
  const speakerGap = (speakerCalibrationAvg != null && speakerListenerSelfRatingAvg != null)
    ? -(speakerListenerSelfRatingAvg - speakerCalibrationAvg)
    : 0;

  const getState = (gap: number): 'calibrated' | 'overconfident' | 'underconfident' => {
    if (Math.abs(gap) <= 0.5) return 'calibrated';
    return gap < 0 ? 'overconfident' : 'underconfident';
  };

  return {
    listener: { avgGap: listenerGap, state: getState(listenerGap), sessionCount: listenerSessionCount },
    speaker: { avgGap: speakerGap, state: getState(speakerGap), sessionCount: speakerSessionCount },
  };
}
