/**
 * @file device-id.ts
 * @description P1799 Solution §1: a device keeps one id per browser profile and account, so a device that reloads during
 * a recording rejoins the same recording under the same device row (a new span of the same tile). The id is per account
 * because everyone present in a recording can read it: one id shared by two accounts on one browser would link them.
 */
const KEY_PREFIX = 'cp-recording-device-id:';
/** A device id names bucket objects, so it is a plain token; the database refuses anything else (same pattern). */
export const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
/** Per-tab ids, by account, used when storage is missing, refuses, or does not keep what it is given. */
const fallback = new Map<string, string>();

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function tabId(userId: string): string {
  let id = fallback.get(userId);
  if (!id) {
    id = newId();
    fallback.set(userId, id);
  }
  return id;
}

/** This browser profile's recording device id for this account; made once and kept. Otherwise a per-tab id. */
export function recordingDeviceId(
  userId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
): string {
  if (!storage) return tabId(userId);
  const key = KEY_PREFIX + userId;
  try {
    const have = storage.getItem(key);
    if (have && DEVICE_ID_PATTERN.test(have)) return have;
    const id = newId();
    storage.setItem(key, id);
    // Storage that accepts a write and keeps nothing (some private modes) would give a new id on every call.
    return storage.getItem(key) === id ? id : tabId(userId);
  } catch {
    return tabId(userId);
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
