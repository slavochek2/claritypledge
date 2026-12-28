/**
 * @file p1942-tap-check.ts
 * @description P1942: which microphone is really live. The phone shows a person what to tap, and the other side of the call
 * measures the loudest sample of each turn. Android's own report cannot prove this. Loudness only: nothing is recorded.
 */
import type { Page } from '@playwright/test';

const TURNS = ['the LARK microphone', 'the HEADSET', 'the BOTTOM EDGE of the phone'];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fills the phone's screen with text; with choices, answers with the one pressed. */
function show(phone: Page, text: string, colour: string, choices: string[] = []): Promise<string> {
  return phone.evaluate(({ text, colour, choices }) => new Promise<string>((done) => {
    document.getElementById('p1942-tap')?.remove();
    const box = document.createElement('div');
    box.id = 'p1942-tap';
    box.style.cssText = `position:fixed;inset:0;z-index:2147483647;background:${colour};color:#fff;display:flex;flex-direction:column;gap:20px;align-items:center;justify-content:center;text-align:center;font:700 32px sans-serif;padding:24px;pointer-events:auto`;
    const line = document.createElement('div');
    line.textContent = text;
    box.append(line);
    for (const c of choices) {
      const b = document.createElement('button');
      b.textContent = c;
      b.style.cssText = 'min-height:64px;width:100%;border-radius:16px;background:#fff;color:#111;font:700 24px sans-serif';
      b.addEventListener('pointerup', (e) => { e.stopPropagation(); done(c); });
      box.append(b);
    }
    (document.querySelector('[data-testid="call-screen"]') ?? document.body).append(box);
    if (choices.length === 0) done('');
  }), { text, colour, choices });
}

/** Loudest sample the other side receives over `ms`. */
export function loudest(mac: Page, ms: number): Promise<number> {
  return mac.evaluate(async (ms) => {
    const w = window as unknown as { __tap?: AnalyserNode };
    if (!w.__tap) {
      const ctx = new AudioContext();
      await ctx.resume();
      w.__tap = ctx.createAnalyser();
      w.__tap.fftSize = 8192;
      for (const a of document.querySelectorAll('audio')) if (a.srcObject instanceof MediaStream && a.srcObject.getAudioTracks().length) ctx.createMediaStreamSource(a.srcObject).connect(w.__tap);
    }
    const buf = new Float32Array(8192);
    let max = 0;
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) {
      w.__tap.getFloatTimeDomainData(buf);
      for (const v of buf) max = Math.max(max, Math.abs(v));
    }
    return Number(max.toFixed(4));
  }, ms);
}

/** Each turn starts when the person presses, so nobody is late for one. */
export async function tapCheck(phone: Page, mac: Page): Promise<void> {
  const line: string[] = [];
  for (const what of TURNS) {
    await show(phone, `Next: TAP ${what}. Press when you are ready, then keep tapping until it says STOP.`, '#1d4ed8', ['READY']);
    await show(phone, `TAP ${what} now, again and again`, '#15803d');
    await pause(2500);
    line.push(`${what} ${await loudest(mac, 7000)}`);
    await show(phone, 'STOP. Hands off.', '#b91c1c');
    await pause(2000);
    line.push(`quiet after ${await loudest(mac, 2000)}`);
  }
  console.log(`[P1942 tap] ${line.join(' | ')}`);
}

/** Where the person really hears the other side's voice. The question never says where Android puts them. */
export async function whereHeard(phone: Page, nth: string, said: string): Promise<void> {
  const heard = await show(phone, `Sound ${nth}. A voice is counting. Take the headset off and on. Where does the voice come from?`, '#1d4ed8', ['Only the headset', 'Only the phone', 'Both', 'I hear no voice']);
  console.log(`[P1942 tap] sound ${nth}: Android says ${said}, the person hears: ${heard}`);
  await show(phone, 'Wait, changing the sound', '#374151');
}
