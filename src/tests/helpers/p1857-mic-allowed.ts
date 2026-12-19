/**
 * @file p1857-mic-allowed.ts
 * @description D84: the meeting-link page asks its own question while the browser has not been asked about the microphone.
 * A test about anything else gives the browser an allowed microphone, so that question does not stand in its way.
 */
export function allowMicrophone(): () => void {
  const had = Object.getOwnPropertyDescriptor(navigator, 'permissions');
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: async () => ({ state: 'granted', addEventListener: () => undefined, removeEventListener: () => undefined }) },
  });
  return () => {
    if (had) Object.defineProperty(navigator, 'permissions', had);
    else delete (navigator as unknown as Record<string, unknown>).permissions;
  };
}
