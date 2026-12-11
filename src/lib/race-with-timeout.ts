/**
 * P525: Race a promise against a timeout. Rejects with a descriptive error if the promise
 * doesn't resolve within `ms` milliseconds. Cleans up the timer on success to prevent leaks.
 */
export function raceWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout>;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`Live state update timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timeoutId));
}
