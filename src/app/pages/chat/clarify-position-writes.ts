/**
 * P1632: the position saves still in flight, per point. The draft card registers each save; Publish waits for that point's saves before it
 * sends, because the server reads the owner's position when it publishes and a tap on Agree followed at once by Publish could reach it first
 * (the server then refuses with "set your position first", found by the e2e smoke about half the time).
 */
const inFlight = new Map<string, Set<Promise<unknown>>>();

/** Called by the card with each position save; the entry clears itself when the save settles either way. */
export function trackPositionWrite(pointId: string, write: Promise<unknown>): void {
  const set = inFlight.get(pointId) ?? new Set<Promise<unknown>>();
  set.add(write);
  inFlight.set(pointId, set);
  const done = () => {
    set.delete(write);
    if (set.size === 0 && inFlight.get(pointId) === set) inFlight.delete(pointId);
  };
  write.then(done, done);
}

/** A save normally answers or gives up by itself (its retries end in about a minute); Publish never waits longer than this for one. */
export const PUBLISH_WAIT_CAP_MS = 15_000;

/**
 * Null when no save of this point is in flight, so a Publish with nothing to wait for is sent in the same tick as the tap. Otherwise a
 * promise that resolves once no save of this point is in flight, a save started during the wait included, or at the cap.
 */
export function positionWritesSettled(pointId: string, capMs = PUBLISH_WAIT_CAP_MS): Promise<void> | null {
  if (!inFlight.get(pointId)?.size) return null;
  return (async () => {
    const until = Date.now() + capMs;
    for (let set = inFlight.get(pointId); set && set.size > 0; set = inFlight.get(pointId)) {
      const left = until - Date.now();
      if (left <= 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.allSettled([...set]), new Promise<void>((done) => { timer = setTimeout(done, left); })]);
      clearTimeout(timer);
    }
  })();
}
