/**
 * @file web-push-registration.tsx
 * @description P1812: registers this browser for push on sign-in and each time the page becomes visible
 * (registerThisBrowser limits that to once a day), ends the subscription on a sign-out, and opens the page a
 * notification click sent through the service worker ('cp-open') or the Android app (P1930), without a reload. Renders nothing.
 */
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { onBeforeSignOut } from '@/app/data/before-sign-out';
import { onAppOpenChat, tellAppChatInView } from '@/lib/store-app-messages';
import { leaveBeforeSignOut, notePushSession, registerThisBrowser, sessionIdOf, sitePathOrNull } from '@/lib/web-push-registration';

/** Leaving these by a router move would strand a partner or lose unsaved writing: the page stays, a new window opens. */
const STAYS = new RegExp(
  '^/(' +
    [
      '(live|transcribe|story|meet|create|co-create|sign-pledge)(/|$)',
      'events/[^/]+/(meet|room|ready|prepare|close|host)(/|$)',
      'agreements/new(/|$)',
      'letters/drafts/',
      'letter/[^/]+/compose',
      'p/[^/]+/canvas/',
    ].join('|') +
    ')',
);

export function WebPushRegistration() {
  const { session, isLoading } = useAuth();
  const navigate = useNavigate();
  const userId = session?.user?.id ?? null;
  const sessionId = sessionIdOf(session?.access_token);
  useEffect(() => {
    // While the saved sign-in is still being restored there is no session yet; that is not a sign-out.
    if (isLoading) return;
    notePushSession(sessionId);
    void registerThisBrowser(userId);
    const onVisible = () => { if (!document.hidden) void registerThisBrowser(userId); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, sessionId, isLoading]);
  // Start the browser's clean-up before the network sign-out, so a closed tab cannot skip it.
  useEffect(() => onBeforeSignOut(() => leaveBeforeSignOut()), []);
  useEffect(() => {
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    if (!sw) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: unknown; url?: unknown } | null;
      const path = data?.type === 'cp-open' ? sitePathOrNull(data.url) : null;
      if (!path) return;
      const goes = !STAYS.test(window.location.pathname);
      e.ports?.[0]?.postMessage(goes); // the worker opens a new window when this tab stays
      if (goes) navigate(path);
    };
    sw.addEventListener('message', onMessage);
    return () => sw.removeEventListener('message', onMessage);
  }, [navigate]);
  useEffect(() => tellAppChatInView(), []);
  // P1930: a message notification tapped in the Android app. A page that must not be left stays. The
  // notification goes once the chat is in view (useAppChatInView), so a chat that fails to load keeps it.
  useEffect(() => onAppOpenChat((conversationId) => {
    if (STAYS.test(window.location.pathname)) return;
    navigate(`/chats/c/${conversationId}`);
  }), [navigate]);
  return null;
}
