/**
 * @file topics-reveal.ts
 * @description P1733 step 0 mockups: what tapping a drafted topic does (opens its draft card).
 */

/** Scrolls a drafted topic's card into view and rings it for a moment: what "tapping a drafted row opens its draft" means here. */
export function revealDraft(draftId: string): void {
  const el = document.getElementById(`mock-draft-${draftId}`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('ring-2', 'ring-blue-500');
  window.setTimeout(() => el.classList.remove('ring-2', 'ring-blue-500'), 1500);
}
