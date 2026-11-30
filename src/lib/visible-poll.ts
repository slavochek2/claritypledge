/**
 * @file visible-poll.ts
 * @description A poll that runs only while the tab is visible. Hidden, it makes no request at all; the moment the tab is visible again
 * it runs once and resumes its pace. Returns the function that stops it for good. Used by every transcript-state read that repeats
 * (P1604): a forgotten background tab must cost nothing.
 */
export function startVisiblePoll(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const visible = () => document.visibilityState !== 'hidden';
  const start = () => { if (timer === null) timer = setInterval(fn, ms); };
  const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
  const onChange = () => {
    if (visible()) { fn(); start(); } else stop();
  };
  if (visible()) start();
  document.addEventListener('visibilitychange', onChange);
  return () => { stop(); document.removeEventListener('visibilitychange', onChange); };
}

/**
 * P1711 (review round 10, Codex 3): run a one-off read now if the tab is visible, otherwise once the moment it is shown.
 * A hidden tab makes no requests (metered-services rule 3). Returns the function that cancels a read still waiting.
 */
export function whenVisible(fn: () => void): () => void {
  if (document.visibilityState !== 'hidden') {
    fn();
    return () => {};
  }
  const onChange = () => {
    if (document.visibilityState === 'hidden') return;
    document.removeEventListener('visibilitychange', onChange);
    fn();
  };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
