/**
 * @file load-on-demand.ts
 * @description P1587: the services and texts loaded at first use instead of in the file every opening downloads. Each
 * load is bounded (P1848: no wait without a limit), so a download that never answers fails into the caller's own error
 * path instead of a screen that waits forever.
 */
import { withDeadline } from '@/lib/load-with-deadline';

export const loadPointsModule = () => withDeadline(import('@/app/data/points-service'));
export const loadStoriesModule = () => withDeadline(import('@/app/data/stories-service'));
export const loadLettersModule = () => withDeadline(import('@/app/data/letters-service'));
export const loadCanvasModule = () => withDeadline(import('@/app/data/canvas-service'));
export const loadCanvasDraftModule = () => withDeadline(import('@/app/data/canvas-draft-service'));
export const loadEventsModule = () => withDeadline(import('@/app/data/events-service'));
export const loadAgreementsModule = () => withDeadline(import('@/app/data/agreements-service'));
export const loadTermsPromptModule = () => withDeadline(import('@/app/content/terms-prompt'));
// P1987: the terms popups, fetched once a prompt is due and before it is shown.
export const loadTermsDialogModule = () => withDeadline(import('@/app/components/live-meeting/terms-update-dialog'));
export const loadTermsNoticeModule = () => withDeadline(import('@/app/components/legal/terms-notice-banner'));

export const loadPointsService = async () => (await loadPointsModule()).pointsService;
