/**
 * @file schedule-visible.ts
 * @description P1751: schedules a one-shot debounced callback only while the tab is visible;
 * defers across hidden -> visible transitions without re-firing once dispatched.
 */
export function scheduleWhenVisible(delayMs: number, run: () => void): () => void {
  let active = true;
  let dispatched = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const fire = () => {
    if (!active || dispatched || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    dispatched = true;
    run();
  };

  const schedule = () => {
    if (!active || dispatched) return;
    clearTimeout(timer);
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    timer = setTimeout(fire, delayMs);
  };

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') clearTimeout(timer);
    else if (!dispatched) schedule();
  };

  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  schedule();

  return () => {
    active = false;
    clearTimeout(timer);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
  };
}
