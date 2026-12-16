/**
 * @file ClarifyPartner.tsx
 * @description P1632: a thread opened with a fixed partner ("+ Add a story" on a point, "+ Add a point" on a story) shows that point or story at its top, so it
 * is clear what is being added to. The chat's own attachment card in its compact, read-only form: no vote buttons, no "+ Add a story", nothing to press.
 */
import type { ClarifyThreadStart } from '@/app/data/clarify-story-types';
import { AttachmentCard } from './AttachmentCard';

export function ClarifyPartner({ start, userId }: { start: ClarifyThreadStart | null; userId: string }) {
  const partner = start?.kind === 'for_point' && start.pointId ? { kind: 'point' as const, id: start.pointId }
    : start?.kind === 'for_story' && start.storyId ? { kind: 'story' as const, id: start.storyId } : null;
  if (!partner) return null;
  return (
    <div className="px-3 pb-1" data-testid="clarify-partner">
      <AttachmentCard kind={partner.kind} id={partner.id} viewerId={userId} compact />
    </div>
  );
}
