/**
 * @file CanvasPositionAsk.tsx
 * @description P1779 D3: a picked canvas point you hold no position on asks for one before the round can start.
 * Founder UAT: the standard point card (CanvasRoundPointCard), with the instruction above it.
 */
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import type { PositionType } from '@/app/types';
import { CanvasRoundPointCard } from './CanvasRoundPointCard';

export function CanvasPositionAsk({ topic, viewerId, onSaved }: { topic: EligibleRoundTopic; viewerId: string; onSaved: (position: PositionType) => void }) {
  const canvas = topic.canvas;
  if (!canvas) return null;
  const point = {
    id: topic.id,
    text: topic.label,
    visibility: topic.visibility === 'public' ? 'public' as const : 'private' as const,
    canvas: { ownerId: canvas.ownerId, name: canvas.name, ownerName: canvas.ownerName },
    position: null,
  };
  return (
    <div data-testid="listening-canvas-position-ask" className="space-y-1">
      <CanvasRoundPointCard point={point} viewerId={viewerId} onChange={(position) => { if (position) onSaved(position); }} />
    </div>
  );
}
