/**
 * @file point-stories-events.ts
 * @description P1632: the signal that a point's stories changed (a story was published on it from the Mirror). Whatever shows that point's story row
 * (the point card in a chat) answers by reading its stories again, so the new story shows without a reload. Same tab only; a listener that throws never
 * stops the rest. The pattern of canvas-rename-events.
 */

type Listener = (pointId: string) => void;

const listeners = new Set<Listener>();

export function emitPointStoriesChanged(pointId: string): void {
  for (const listener of [...listeners]) {
    try {
      listener(pointId);
    } catch {
      /* one listener's failure is not the others' */
    }
  }
}

/** Returns the way to stop listening. */
export function subscribePointStoriesChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
