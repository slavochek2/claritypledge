/**
 * @file use-topic-preview.ts
 * @description The words (and a canvas point's source) of what a round is about, read once per round.
 */
import { useEffect, useState } from 'react';
import { getRoundTopicPreview } from '@/app/data/call-listening-game';
import type { RoundTopicPreview } from '@/app/data/call-listening-topics';

export function useTopicPreview(
  roundId: string | null | undefined,
  pointId: string | null | undefined,
  storyId: string | null | undefined,
) {
  const [preview, setPreview] = useState<RoundTopicPreview | null>(null);
  useEffect(() => {
    if (!pointId && !storyId) { setPreview(null); return; }
    let alive = true;
    void getRoundTopicPreview(roundId, pointId ?? null, storyId ?? null).then((p) => { if (alive) setPreview(p); });
    return () => { alive = false; };
  }, [roundId, pointId, storyId]);
  return preview;
}
