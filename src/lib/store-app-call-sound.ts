/**
 * @file store-app-call-sound.ts
 * @description P1942: inside the Android app, where a running call's sound plays and which microphone it records, both as
 * Android reports them (CallSound.java), and a person's pick of either. Outside the app, in an older app or below Android 12
 * there is never a state, and the device menu stays as it was.
 *
 * Android gives a call one device for both directions. The headset's sound with ANOTHER microphone (`split`) works only when
 * the microphone was opened without voice processing, so entering and leaving it reopens the microphone, then asks the app.
 * Nothing is remembered: the next call starts where Android puts it.
 */
import { useSyncExternalStore } from 'react';
import { reopenMic } from '@/lib/audio/mic-owner';
import { micIsRaw, preferredDevice, rememberDevice, setMicRaw } from '@/lib/calls/call-devices';
import { listen, quietly, shell } from '@/lib/store-app-calls';

/** `name` is empty for the phone's own parts. */
export interface SoundDevice { id: string; name: string }
export interface CallSound {
  split: boolean;
  /** Null: Android does not say. */
  output: string | null;
  mic: string | null;
  outputs: SoundDevice[];
  mics: SoundDevice[];
}
/** `mic`: the microphone picked for a split. Android chooses which one it gives, and the app refuses when it is another. */
export interface SoundPlan { output: string; split: boolean; mic?: string }

const HEADSET = 'headset';

let now: CallSound | null = null;
/** The person picked a microphone other than the headset's in this call: the headset, picked again, keeps it. */
let ownMic = false;
let triedLeaving = false;
/** Counts calls: a move the end of its call overtook must leave nothing behind. */
let callNo = 0;
let moving: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

function set(next: CallSound | null): void {
  now = next;
  listeners.forEach((l) => l());
}

function devicesOf(v: unknown): SoundDevice[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((d: Partial<SoundDevice> | null) => (typeof d?.id === 'string' ? [{ id: d.id, name: typeof d.name === 'string' ? d.name : '' }] : []));
}

function soundOf(v: unknown): CallSound | null {
  const o = v as (Partial<CallSound> & { available?: unknown }) | null;
  if (o?.available !== true) return null;
  const outputs = devicesOf(o.outputs);
  if (outputs.length === 0) return null;
  const id = (x: unknown) => (typeof x === 'string' ? x : null);
  return { split: o.split === true, output: id(o.output), mic: id(o.mic), outputs, mics: devicesOf(o.mics) };
}

export function callSound(): CallSound | null {
  return now;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** A move is under way: whoever only listens in lets go of the microphone, or the old device stays open under the new one. */
export function useCallSoundMoving(): boolean {
  return useSyncExternalStore(subscribe, () => moving !== null, () => false);
}

export function useCallSound(): CallSound | null {
  return useSyncExternalStore(subscribe, callSound, () => null);
}

/** What a pick asks of the app. Null: nothing can give it. */
export function planPick(s: CallSound, kind: 'mic' | 'speaker', id: string, keepOwnMic: boolean): SoundPlan | null {
  if (kind === 'speaker') return { output: id, split: id === HEADSET && keepOwnMic };
  if (id === HEADSET) return { output: HEADSET, split: false };
  if (s.output === HEADSET) return { output: HEADSET, split: true, mic: id };
  return s.mic === id && s.output ? { output: s.output, split: false } : null;
}

/** Opens the microphone the way this plan needs it. False: it did not move, and stays as it was. */
async function micFor(split: boolean): Promise<boolean> {
  // A microphone remembered from the browser's own list is a route on Android, and would pull the sound back to itself.
  const pinned = preferredDevice('mic');
  if (micIsRaw() === split && !pinned) return true;
  rememberDevice('mic', null);
  const before = micIsRaw();
  const mine = callNo;
  setMicRaw(split);
  return reopenMic(micReleased, () => {
    setMicRaw(before && mine === callNo);
    rememberDevice('mic', pinned);
  });
}

/** Until Android reports that nothing records, at most 2 seconds. */
async function micReleased(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const r = (await quietly(() => shell()?.getCallSound?.())) as { mic?: unknown } | null;
    if (typeof r?.mic !== 'string') return;
    await new Promise((done) => setTimeout(done, 100));
  }
}

async function ask(plan: SoundPlan): Promise<boolean> {
  const r = await quietly(() => shell()?.setCallSound?.({ ...plan }));
  const next = soundOf(r);
  if (next && now) set(next);
  return (r as { ok?: unknown } | null)?.ok === true;
}

async function move(plan: SoundPlan): Promise<boolean> {
  const from = now;
  const mine = callNo;
  if (!from || !(await micFor(plan.split)) || mine !== callNo) return false;
  if (await ask(plan)) return true;
  // Refused: back to where the call was, never a half-made split (its microphone has no echo removal). A split whose headset
  // is gone is not gone back to: the call is on the phone's speaker, and keeps the echo removal it now has.
  const back = plan.split !== from.split && (!from.split || from.output === HEADSET);
  if (mine === callNo && back && (await micFor(from.split))) await ask({ output: from.output ?? HEADSET, split: from.split });
  return false;
}

/** One move at a time; a pick that meets one waits for it. */
async function oneAtATime(run: () => Promise<boolean>): Promise<boolean> {
  while (moving) await moving;
  const mine = run().catch(() => false);
  moving = mine;
  listeners.forEach((l) => l());
  try {
    return await mine;
  } finally {
    if (moving === mine) moving = null;
    listeners.forEach((l) => l());
  }
}

/** A person's pick in the device menu. False: the call stayed where it was. */
export async function pickCallSound(kind: 'mic' | 'speaker', id: string): Promise<boolean> {
  const ok = await oneAtATime(async () => {
    const plan = now && planPick(now, kind, id, ownMic);
    if (!plan || !(await move(plan))) return false;
    if (kind === 'mic') ownMic = id !== HEADSET;
    return true;
  });
  leaveBrokenSplit(); // the headset may have gone while the move ran
  return ok;
}

/** The headset went away during a split: the sound is on the phone's speaker, where the others would hear themselves back. */
function leaveBrokenSplit(): void {
  if (now?.output === HEADSET) triedLeaving = false;
  if (moving || triedLeaving || !now?.split || !now.output || now.output === HEADSET) return;
  triedLeaving = true; // once per lost headset: a refusal must not reopen the microphone over and over
  const mine = callNo;
  const leave = (triesLeft: number) => {
    // The headset may be back by a later try: with a microphone the split is whole again, without one it is left all the same.
    if (mine !== callNo || !now?.split || !now.output || (now.output === HEADSET && now.mic)) return;
    const output = now.output;
    void oneAtATime(() => move({ output, split: false })).then((ok) => {
      // Still the split's microphone: the new one did not open, and the call has none. Android may be busy with the headset.
      if (!ok && micIsRaw() && triesLeft > 0) setTimeout(() => leave(triesLeft - 1), 2000);
    });
  };
  leave(2);
}

/** Follows the app for as long as the call is connected; returns the call that stops it. */
export function watchCallSound(): () => void {
  if (typeof shell()?.setCallSound !== 'function') return () => {};
  let on = true;
  const take = (v: unknown) => {
    const next = soundOf(v);
    if (!on || !next) return;
    set(next);
    leaveBrokenSplit();
  };
  const off = listen('callSound', take);
  void quietly(() => shell()?.getCallSound?.()).then(take);
  return () => {
    on = false;
    off();
    callNo += 1;
    ownMic = false;
    triedLeaving = false;
    setMicRaw(false);
    set(null);
  };
}
