/**
 * @file alone-question-copy.ts
 * @description P1965: the words of "Are you still there?" that more than one place shows (the spec's UI Contract).
 */
import { t } from '@lingui/core/macro';
import { copyOf } from '@/i18n/copy';
import { formatCountdown } from './call-plan-banner-model';

export const ALONE_COPY = copyOf(() => ({
  title: t`Are you still there?`,
  stay: t`Stay`,
  failed: t`Could not reach the server. Press Stay again.`,
  notice: t`You have been alone in this meeting for 20 minutes.`,
  tapToReturn: t`Are you still there? Tap to return`,
} as const));

/** "1:45" */
export const timeLeft = (seconds: number) => formatCountdown(seconds * 1000);
