/**
 * @file take-browser.ts
 * @description What a take needs from the browser besides the camera: the device's name, beeps, and the saved file.
 */

const REVOKE_AFTER_MS = 30_000;

interface Hints { getHighEntropyValues?: (names: string[]) => Promise<{ model?: string; platform?: string; platformVersion?: string }> }
/** The phone model, as far as the browser tells: frame rates differ per phone. The plain user agent hides it on Android. */
export async function deviceName(): Promise<string> {
  const hints = (navigator as Navigator & { userAgentData?: Hints }).userAgentData;
  try {
    const h = await hints?.getHighEntropyValues?.(['model', 'platformVersion']);
    const name = [h?.model, h?.platform, h?.platformVersion].filter(Boolean).join(' ');
    if (name) return name;
  } catch { /* the user agent below has to do */ }
  return navigator.userAgent.slice(0, 200);
}

export interface Beeps { beep: (hz: number) => void; close: () => void }
type AudioCtor = typeof AudioContext;
/** Made inside the click, so the browser lets it play. */
export function openBeeps(): Beeps {
  const Ctor: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  let audio: AudioContext | null = null;
  try { audio = Ctor ? new Ctor() : null; } catch { audio = null; }
  return {
    beep: (hz) => {
      if (!audio) return;
      try {
        const osc = audio.createOscillator();
        osc.frequency.value = hz;
        osc.connect(audio.destination);
        osc.start();
        osc.stop(audio.currentTime + 0.15);
      } catch { /* no sound is not a failed take */ }
    },
    close: () => { audio?.close().catch(() => undefined); audio = null; },
  };
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Not at once: the browser may still be reading the link.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
