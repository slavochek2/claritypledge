/*
 * P1711 D21: the incoming-call notification's click handler, added to the generated service worker through workbox
 * importScripts (vite.config.ts). A click focuses an open tab of this site, or opens the chat the call is in.
 * The notification's data is { url } (a same-site path set by src/lib/calls/call-notify.ts); anything else opens "/".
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
