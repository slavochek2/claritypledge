/**
 * @file artifacts-labels.ts
 * @description The words for the Artifacts tabs and lists, shared by the page and its search results (P1782).
 */
import type { ArtifactList, ArtifactTab } from './artifacts-location';

export const TAB_LABEL: Record<ArtifactTab, string> = { letters: 'Letters', canvases: 'Canvases' };
export const LIST_LABEL: Record<ArtifactList, string> = {
  drafts: 'Drafts',
  sent: 'Sent',
  received: 'Received',
  'canvas-drafts': 'Drafts',
  mine: 'Mine',
  shared: 'Shared with me',
};
