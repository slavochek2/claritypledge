/**
 * @file topics-reveal.ts
 * @description P1733 step 0 mockups: what tapping a drafted topic does (opens its draft card).
 */

/** The DOM id of a draft card inside one frame. */
export const draftDomId = (frameId: string, draftId: string): string => `${frameId}-draft-${draftId}`;

/** Scrolls a drafted topic's card into view and rings it for a moment: what "tapping a drafted row opens its draft" means here. */
export function revealDraft(frameId: string, draftId: string): void {
  // ids are scoped by frame: the compare view mounts the same preset (and the same draft ids) three times
  const el = document.getElementById(draftDomId(frameId, draftId));
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('ring-2', 'ring-blue-500');
  window.setTimeout(() => el.classList.remove('ring-2', 'ring-blue-500'), 1500);
}
