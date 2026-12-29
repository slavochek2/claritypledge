/**
 * @file still-there-notice.ts
 * @description P1965: the browser notification of "Are you still there?". Apart from call-notify.ts, whose tags belong to one
 * ring each and stay closed for good: this question comes back every 20 minutes. Shown only where the person has allowed
 * notifications already; it never asks. Silent, because the page plays the sound.
 *
 * Shows and closes run one after another, so a close that crosses a show still on its way leaves nothing behind. What is up is
 * kept at hand, so a page that is being closed can take it away at once: it gets no more answers from the browser.
 * A press on it is handled in public/call-notify-sw.js, which asks the site's tabs which one holds the call.
 */
import { notifyPermission, noticeWorker } from './call-notify';

const tagOf = (conversationId: string) => `still-there-${conversationId}`;

/** What this page has shown, by a worker or (local development) without one. */
let up: Notification[] = [];
function closeUp(): void {
  up.forEach((n) => n.close());
  up = [];
}
let last: Promise<void> = Promise.resolve();
function inOrder(work: () => Promise<void>): Promise<void> {
  last = last.then(work).catch(() => undefined); // a refused notification: the sound and the question go on
  return last;
}

export interface StillThereNotice {
  conversationId: string;
  title: string;
  body: string;
  /** A same-site path a press opens when the site has no tab open any more. */
  url: string;
}

export function showStillThere({ conversationId, title, body, url }: StillThereNotice): Promise<void> {
  return inOrder(async () => {
    if (notifyPermission() !== 'granted') return;
    const options: NotificationOptions = { body, tag: tagOf(conversationId), icon: '/icons/icon-192.png', data: { url, conversationId }, requireInteraction: true, silent: true };
    const worker = await noticeWorker();
    if (worker) {
      await worker.showNotification(title, options);
      up = await worker.getNotifications({ tag: options.tag });
      return;
    }
    const shown = new Notification(title, options);
    shown.onclick = () => window.focus();
    closeUp();
    up = [shown];
  });
}

export function closeStillThere(conversationId: string): Promise<void> {
  closeUp();
  return inOrder(async () => {
    closeUp(); // a show that was still on its way
    const worker = await noticeWorker();
    (await worker?.getNotifications({ tag: tagOf(conversationId) }))?.forEach((n) => n.close());
  });
}

/** While the question is open, this tab says yes when the worker asks who holds that call. Returns the call that stops it. */
export function answerWhoHoldsTheCall(conversationId: string): () => void {
  const worker = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
  if (!worker) return () => {};
  const onMessage = (e: MessageEvent) => {
    const ask = e.data as { type?: unknown; conversationId?: unknown } | null;
    if (ask?.type === 'cp-holds-call' && ask.conversationId === conversationId) e.ports?.[0]?.postMessage(true);
  };
  worker.addEventListener('message', onMessage);
  return () => worker.removeEventListener('message', onMessage);
}
