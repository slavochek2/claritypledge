/**
 * @file call-devices.ts
 * @description P1777 D1: the microphone, camera and speaker a person chose, remembered in this browser only (never sent to
 * the server), and the device lists the menus show.
 *
 * Invariant: a chosen device is a wish, never a requirement. Opening for a join asks for exactly it and tries once more with
 * no device at all if that fails (a stale id after an unplug fails the request, see mic-owner.ts). P1857 D59: not as `ideal`,
 * which a browser may answer with another camera and no error (seen in Chromium). Only a switch made by hand has no fallback.
 *
 * Needs no engine value: the app shell may import it (P1749).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useState } from 'react';

export type DeviceKind = 'mic' | 'cam' | 'speaker';

const STORE_KEY = 'cp.call-devices.v1';
const BROWSER_KIND: Record<DeviceKind, MediaDeviceKind> = { mic: 'audioinput', cam: 'videoinput', speaker: 'audiooutput' };

type Prefs = Partial<Record<DeviceKind, string>>;

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Prefs = {};
    for (const k of ['mic', 'cam', 'speaker'] as const) {
      const v = (parsed as Record<string, unknown>)[k];
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const prefListeners = new Set<() => void>();

/** The remembered device of this kind, or null (the browser's default). */
export function preferredDevice(kind: DeviceKind): string | null {
  return readPrefs()[kind] ?? null;
}

export function rememberDevice(kind: DeviceKind, deviceId: string | null): void {
  const { [kind]: _old, ...rest } = readPrefs();
  const prefs: Prefs = deviceId ? { ...rest, [kind]: deviceId } : rest;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(prefs));
  } catch {
    // private mode or a full store: the choice holds for this page only, through the listeners below
  }
  prefListeners.forEach((l) => l());
}

export function onDevicePrefsChange(listener: () => void): () => void {
  prefListeners.add(listener);
  return () => prefListeners.delete(listener);
}

/** Constraints for a join: the remembered device, which `openWithWish` drops if it fails. `base` keeps the camera's size limits. */
export function wishConstraints(kind: 'mic' | 'cam', base?: MediaTrackConstraints): MediaTrackConstraints | true {
  const id = preferredDevice(kind);
  if (!id) return base ?? true;
  return { ...(base ?? {}), deviceId: { exact: id } };
}

/** Constraints for a switch made by hand: exactly that device. */
export function exactConstraints(deviceId: string, base?: MediaTrackConstraints): MediaTrackConstraints {
  return { ...(base ?? {}), deviceId: { exact: deviceId } };
}

/** Many phones hold one camera at a time: a second one is refused with these until the first is let go (P1857 R4, measured
 *  on a Galaxy S22 Ultra: 8 of its 12 camera pairs). Any other failure says nothing about the camera in use. */
const CAMERA_BUSY = new Set(['NotReadableError', 'AbortError']);
export function cameraBusy(e: unknown): boolean {
  return CAMERA_BUSY.has((e as { name?: string } | null)?.name ?? '');
}

/** P1942: the microphone is opened without the browser's voice processing, and on no device in particular. Set only while
 *  a call in the Android app plays in the headset and records another microphone (store-app-call-sound.ts). */
const RAW_MIC: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
let rawMic = false;
export function setMicRaw(on: boolean): void {
  rawMic = on;
}
export function micIsRaw(): boolean {
  return rawMic;
}

/**
 * Opens with the remembered device as a wish; if that request fails, once more with no device id (the browser's default).
 * A refusal of the permission itself fails both, and is reported as the second one.
 */
export async function openWithWish(kind: 'mic' | 'cam', base?: MediaTrackConstraints): Promise<MediaStream> {
  const md = navigator.mediaDevices;
  if (kind === 'mic' && rawMic) return md.getUserMedia({ audio: RAW_MIC });
  const wish = wishConstraints(kind, base);
  const key = kind === 'mic' ? 'audio' : 'video';
  if (wish === true || !('deviceId' in wish)) return md.getUserMedia({ [key]: wish });
  try {
    return await md.getUserMedia({ [key]: wish });
  } catch {
    return md.getUserMedia({ [key]: base ?? true });
  }
}

/** The browser can send sound to a chosen output (Chrome, Edge, Firefox; not Safari on iPhone). */
export function speakerSelectable(): boolean {
  return typeof HTMLMediaElement !== 'undefined' && typeof (HTMLMediaElement.prototype as { setSinkId?: unknown }).setSinkId === 'function';
}

/** Sends this element's sound to the remembered speaker. Never throws: a gone speaker leaves the default. */
export function applySpeaker(el: HTMLMediaElement, deviceId: string | null = preferredDevice('speaker')): Promise<boolean> {
  const sink = (el as HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId;
  if (typeof sink !== 'function') return Promise.resolve(false);
  return sink.call(el, deviceId ?? '').then(() => true, () => false);
}

export interface DeviceOption {
  deviceId: string;
  label: string;
}

export interface DeviceLists {
  mic: DeviceOption[];
  cam: DeviceOption[];
  speaker: DeviceOption[];
  /** The browser gave names: permission was granted for this kind. Before that, the menus ask first. */
  named: { mic: boolean; cam: boolean };
}

const EMPTY: DeviceLists = { mic: [], cam: [], speaker: [], named: { mic: false, cam: false } };

const FALLBACK_LABEL: Record<DeviceKind, string> = copyOf(() => ({ mic: t`Microphone`, cam: t`Camera`, speaker: t`Speaker` })); // [copy]

export async function listDevices(): Promise<DeviceLists> {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!md?.enumerateDevices) return EMPTY;
  let all: MediaDeviceInfo[];
  try {
    all = await md.enumerateDevices();
  } catch {
    return EMPTY;
  }
  const pick = (kind: DeviceKind): DeviceOption[] => {
    const seen = new Set<string>();
    const out: DeviceOption[] = [];
    for (const d of all) {
      // "default" and "communications" (Chrome) repeat a real device under a second id; the real entries are kept.
      if (d.kind !== BROWSER_KIND[kind] || !d.deviceId || d.deviceId === 'default' || d.deviceId === 'communications') continue;
      if (seen.has(d.deviceId)) continue;
      seen.add(d.deviceId);
      out.push({ deviceId: d.deviceId, label: d.label || `${FALLBACK_LABEL[kind]} ${out.length + 1}` });
    }
    return out;
  };
  const named = (kind: DeviceKind) => all.some((d) => d.kind === BROWSER_KIND[kind] && d.label !== '');
  return { mic: pick('mic'), cam: pick('cam'), speaker: speakerSelectable() ? pick('speaker') : [], named: { mic: named('mic'), cam: named('cam') } };
}

/** The device lists, refreshed when a device is plugged in or out, and on `refresh()` (after a permission was given). */
export function useDeviceLists(active: boolean): { lists: DeviceLists; refresh: () => void; prefs: Prefs } {
  const [lists, setLists] = useState<DeviceLists>(EMPTY);
  const [prefs, setPrefs] = useState<Prefs>(() => readPrefs());
  const [bump, setBump] = useState(0);
  const refresh = useCallback(() => setBump((b) => b + 1), []);
  useEffect(() => onDevicePrefsChange(() => setPrefs(readPrefs())), []);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const read = () => void listDevices().then((l) => { if (live) setLists(l); });
    read();
    const md = navigator.mediaDevices;
    md?.addEventListener?.('devicechange', read);
    return () => {
      live = false;
      md?.removeEventListener?.('devicechange', read);
    };
  }, [active, bump]);
  return { lists, refresh, prefs };
}

/** Which entry carries the check mark: the device in use when known, else the remembered one, else the first. */
export function selectedId(options: DeviceOption[], inUse: string | null | undefined, remembered: string | null | undefined): string | null {
  for (const id of [inUse, remembered]) if (id && options.some((o) => o.deviceId === id)) return id;
  return options[0]?.deviceId ?? null;
}

/** The device id a live track is reading from, when the browser says. */
export function trackDeviceId(track: MediaStreamTrack | null | undefined): string | null {
  return (track?.getSettings?.().deviceId as string | undefined) ?? null;
}
