/*
 * P1711 D21: the incoming-call notification's click handler, added to the generated service worker through workbox
 * importScripts (vite.config.ts). A click focuses an open tab of this site, or opens the chat the call is in.
 * The notification's data is { url } (a same-site path set by src/lib/calls/call-notify.ts); anything else opens "/".
 * P1965: tags starting 'still-there-' (src/lib/calls/still-there-notice.ts) are handled by the second listener below, and by
 * no other: call tags start 'call-', and push-sw.js acts on 'chat-' and on ended calls.
 */
self.addEventListener('notificationclick', (event) => {
  const tag = event.notification.tag || '';
  if (!tag.startsWith('call-')) return;
  // P1812: the ending of a call (data.kind 'ended') is handled by push-sw.js.
  if (event.notification.data && event.notification.data.kind === 'ended') return;
  event.notification.close();
  const raw = event.notification.data && event.notification.data.url;
  const path = typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(path) : undefined;
    }),
  );
});

/** Longer than a hidden tab needs to answer, short enough for a click still to be allowed to open a window (Firefox: a second). */
const CALL_TAB_ANSWERS_MS = 700;

/** The first tab that says it holds this call, without waiting for the others; null when none does. */
function tabWithTheCall(tabs, conversationId) {
  return new Promise((done) => {
    const ports = [];
    const finish = (tab) => {
      clearTimeout(timer);
      ports.forEach((p) => p.close());
      done(tab);
    };
    const timer = setTimeout(() => finish(null), tabs.length ? CALL_TAB_ANSWERS_MS : 0);
    for (const tab of tabs) {
      const { port1, port2 } = new MessageChannel();
      ports.push(port1);
      port1.onmessage = (e) => { if (e.data === true) finish(tab); };
      try {
        tab.postMessage({ type: 'cp-holds-call', conversationId }, [port2]);
      } catch {
        // a tab that is just closing: the others are still asked
      }
    }
  });
}

/**
 * P1965: "Are you still there?" was pressed. The call can be minimised on any page of the site and other tabs can be open, so
 * neither the first tab nor the address tells which one it is in: the tabs are asked.
 */
self.addEventListener('notificationclick', (event) => {
  const tag = event.notification.tag || '';
  if (!tag.startsWith('still-there-')) return;
  event.notification.close();
  const data = event.notification.data || {};
  const path = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      const tabs = list.filter((c) => new URL(c.url).origin === self.location.origin && 'focus' in c);
      const tab = (await tabWithTheCall(tabs, data.conversationId)) || tabs[0];
      if (tab) return tab.focus();
      return self.clients.openWindow ? self.clients.openWindow(path) : undefined;
    }),
  );
});
