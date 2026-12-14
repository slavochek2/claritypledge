/**
 * P1812 test fakes for the browser side: a push-capable browser (service worker registration, push manager,
 * subscription, notifications) built on the globals the registration module reads.
 */
import { vi } from 'vitest';

export const VAPID_BYTES = [1, 2, 3, 4, 5];
export const VAPID_KEY = btoa(String.fromCharCode(...VAPID_BYTES)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const OTHER_KEY = btoa(String.fromCharCode(9, 9, 9)).replace(/=+$/, '');

export function bytesBuffer(bytes: number[]): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

export interface FakeSub {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON: () => { keys: { p256dh: string; auth: string } };
  unsubscribe: ReturnType<typeof vi.fn>;
}

export function fakeSub(endpoint = 'https://fcm.googleapis.com/fcm/send/abc', key: number[] = VAPID_BYTES): FakeSub {
  return {
    endpoint,
    options: { applicationServerKey: bytesBuffer(key) },
    toJSON: () => ({ keys: { p256dh: 'p256dh-1', auth: 'auth-1' } }),
    unsubscribe: vi.fn(async () => true),
  };
}

export interface FakeNote { tag: string; close: ReturnType<typeof vi.fn> }
export const note = (tag: string): FakeNote => ({ tag, close: vi.fn() });

export interface FakeBrowser {
  reg: {
    active: object | null;
    pushManager: { getSubscription: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> };
    getNotifications: ReturnType<typeof vi.fn>;
  };
  state: { sub: FakeSub | null; notes: FakeNote[] };
  requestPermission: ReturnType<typeof vi.fn>;
}

/** Installs a browser that has permission, a worker and a push manager. Undo with `removeBrowser`. */
export function installBrowser(permission: string = 'granted'): FakeBrowser {
  const state: FakeBrowser['state'] = { sub: null, notes: [] };
  const reg: FakeBrowser['reg'] = {
    active: {},
    pushManager: {
      getSubscription: vi.fn(async () => state.sub),
      subscribe: vi.fn(async () => (state.sub = fakeSub())),
    },
    getNotifications: vi.fn(async () => state.notes),
  };
  const requestPermission = vi.fn(async () => 'granted');
  vi.stubGlobal('Notification', Object.assign(function Notification() {}, { permission, requestPermission }));
  vi.stubGlobal('PushManager', function PushManager() {});
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: Object.assign(new EventTarget(), { getRegistration: async () => reg }),
  });
  return { reg, state, requestPermission };
}

export function removeBrowser(): void {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
}

export function setHidden(v: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });
}
