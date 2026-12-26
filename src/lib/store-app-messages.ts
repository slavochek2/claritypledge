/**
 * @file store-app-messages.ts
 * @description P1930: the page's side of message notifications in the Android app. Outside the app, or in an app version
 * without them, every call here does nothing.
 * - clearAppChatNotice: a chat was read or opened, so the app removes its notification.
 * - useAppChatInView: this chat, or a thread of it, is in view. The app removes its notification and shows none for it.
 * - tellAppChatInView: the same, said once when the page starts, in case the page before it spoke last.
 * - onAppOpenChat: a notification was tapped while the page is loaded; the page goes to the chat itself.
 */
import { useEffect } from 'react';
import { listen, quietly, shell } from '@/lib/store-app-calls';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function clearAppChatNotice(conversationId: string): Promise<void> {
  if (!UUID.test(conversationId)) return;
  await quietly(() => shell()?.clearChat?.({ conversationId }));
}

/** Every place that shows a chat now (the page, a thread beside it, the call's panel): the newest one is what the app is told. */
let views: { id: string }[] = [];

export function tellAppChatInView(): void {
  void quietly(() => shell()?.setChatInView?.({ conversationId: views.at(-1)?.id ?? null }));
}

export function useAppChatInView(conversationId: string, inView: boolean): void {
  useEffect(() => {
    if (!inView || !UUID.test(conversationId)) return;
    const view = { id: conversationId };
    views = [...views, view];
    tellAppChatInView();
    return () => {
      views = views.filter((v) => v !== view);
      tellAppChatInView();
    };
  }, [conversationId, inView]);
}

/** Subscribes to taps; returns the unsubscribe. */
export function onAppOpenChat(fn: (conversationId: string) => void): () => void {
  return listen('openChat', (d) => {
    const id = d?.conversationId;
    if (typeof id === 'string' && UUID.test(id)) fn(id);
  });
}
