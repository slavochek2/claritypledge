/**
 * @file artifacts-labels.ts
 * @description The words for the Artifacts tabs and lists, shared by the page and its search results (P1782).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { ArtifactList, ArtifactTab } from './artifacts-location';

export const TAB_LABEL: Record<ArtifactTab, string> = copyOf(() => ({ letters: t`Letters`, canvases: t`Canvases` }));
export const LIST_LABEL: Record<ArtifactList, string> = copyOf(() => ({
  drafts: t`Drafts`,
  sent: t`Sent`,
  received: t`Received`,
  'canvas-drafts': t`Drafts`,
  mine: t`Mine`,
  shared: t`Shared with me`,
}));
