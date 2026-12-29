/**
 * @file call-notify.ts
 * @description P1711 D21: the incoming-call notification. Shown only if the person allowed notifications, tagged with the
 * call id, and closed by tag whenever ringing ends. Where a service worker is registered (the live site) it goes through
 * the worker (`registration.showNotification`), because Android Chrome cannot use the page's `Notification` constructor;
 * the worker's click handler is public/call-notify-sw.js. Without a worker (local development) the constructor is used.
 *
 * Permission is asked only from a press (`askNotifications`), never on page load, and never again after a refusal.
 */

const tagOf = (callId: string) => `call-${callId}`;

/** Notifications shown through the constructor, so they can be closed by tag (the worker closes its own by tag). */
const pageShown = new Map<string, Notification>();
/** Review round 1 (Codex 13): a show still in flight per tag, and the tags already closed. A close waits for the show it
 *  crossed, and a show that finishes after its close never leaves a notice up. A call id rings once, so a closed tag stays
 *  closed for the page's life (a few entries per session). */
const pending = new Map<string, Promise<void>>();
const closed = new Set<string>();

export type NotifyPermission = 'granted' | 'denied' | 'default' | 'unsupported';

export function notifyPermission(): NotifyPermission {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

/** Asks for permission; call only from a press. Resolves to the answer (a refusal is final: the browser never asks again). */
export async function askNotifications(): Promise<NotifyPermission> {
  const now = notifyPermission();
  if (now !== 'default') return now;
  try {
    return await Notification.requestPermission();
  } catch {
    return notifyPermission();
  }
}

/** The site's service worker, through which notifications are shown where there is one. */
export async function noticeWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return (await navigator.serviceWorker.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

export interface CallNotice {
  callId: string;
  title: string;
  body: string;
  /** A same-site path the click opens when no tab of the site is open. */
  url: string;
  icon?: string;
}

/** Shows the notice if notifications are allowed; never asks. */
export async function showCallNotice(n: CallNotice): Promise<void> {
  if (notifyPermission() !== 'granted') return;
  const tag = tagOf(n.callId);
  if (closed.has(tag)) return;
  const shown = show(n, tag);
  pending.set(tag, shown);
  try {
    await shown;
  } finally {
    if (pending.get(tag) === shown) pending.delete(tag);
  }
}

async function show(n: CallNotice, tag: string): Promise<void> {
  const options: NotificationOptions = { body: n.body, tag, icon: n.icon ?? '/icons/icon-192.png', data: { url: n.url }, requireInteraction: true };
  const reg = await noticeWorker();
  if (closed.has(tag)) return;
  try {
    if (reg) {
      await reg.showNotification(n.title, options);
      return;
    }
    const shown = new Notification(n.title, options);
    shown.onclick = () => {
      window.focus();
      shown.close();
    };
    pageShown.set(tag, shown);
  } catch {
    // A browser that refuses (a policy, a missing worker method): the card and the sound still show.
  }
}

/** Closes the notice for this call, wherever it was shown. Safe when none is open. */
export async function closeCallNotice(callId: string): Promise<void> {
  const tag = tagOf(callId);
  closed.add(tag);
  await pending.get(tag);
  pageShown.get(tag)?.close();
  pageShown.delete(tag);
  const reg = await noticeWorker();
  if (!reg) return;
  try {
    const list = await reg.getNotifications({ tag });
    // P1812: a "Missed call" the worker put under this tag stays.
    list.filter((x) => (x.data as { kind?: unknown } | null)?.kind !== 'ended').forEach((x) => x.close());
  } catch {
    // nothing to close
  }
}
