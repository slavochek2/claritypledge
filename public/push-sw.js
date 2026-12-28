/*
 * P1812: browser push. Added to the generated service worker through workbox importScripts (vite.config.ts), after
 * call-notify-sw.js. Payloads are JSON: message {conv,title,body,url}, ring {call,conv,...}, stop {call,conv,reason,...}.
 * Notification tags: chat-<conv> for messages (and the neutral notice), call-<id> for a ring and its ending.
 * Clicks: this file acts on tags starting 'chat-' and on call tags whose data.kind is 'ended'; call-notify-sw.js acts
 * on the other call tags, so exactly one handler runs per click.
 */
const NEUTRAL = { title: 'ClarityPledge', body: 'Open ClarityPledge to see what is new', url: '/chats' };
const ICON = '/icons/icon-192.png';

/** A same-site path (one leading slash), or the fallback. */
function sitePath(raw, fallback) {
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : fallback;
}

/** The path of a url, without query or hash, and without a trailing slash (except the root). */
function plainPath(url) {
  try {
    const p = new URL(url, self.location.origin).pathname;
    return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p;
  } catch {
    return '';
  }
}

function text(v, fallback) {
  return typeof v === 'string' && v ? v : fallback;
}

function readPayload(event) {
  try {
    const d = event.data ? event.data.json() : null;
    return d && typeof d === 'object' ? d : null;
  } catch {
    return null;
  }
}

async function siteWindows() {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return list.filter((c) => {
    try {
      return new URL(c.url).origin === self.location.origin;
    } catch {
      return false;
    }
  });
}

const focusedAndVisible = (c) => c.focused === true && c.visibilityState === 'visible';

/**
 * Shows a notice that names people or quotes a message, unless this browser's subscription has ended since the push
 * arrived: a sign-out or another account (web-push-registration.ts) ends it first, then closes what is showing.
 * Asked again after showing: the subscription may have ended, and the clean-up run, while the notice was still on its way.
 */
async function showPrivate(title, options) {
  const ours = async () => Boolean(self.registration.pushManager && (await self.registration.pushManager.getSubscription()));
  if (!(await ours())) return;
  await self.registration.showNotification(title, options);
  if (await ours()) return;
  (await self.registration.getNotifications({ tag: options.tag })).forEach((n) => n.close());
}

function showNeutral() {
  return self.registration.showNotification(NEUTRAL.title, {
    body: NEUTRAL.body,
    tag: 'chat-neutral',
    icon: ICON,
    data: { url: NEUTRAL.url, kind: 'neutral' },
  });
}

async function onMessage(d) {
  const url = sitePath(d.url, null);
  if (typeof d.conv !== 'string' || !d.conv || !url) return showNeutral();
  const wins = await siteWindows();
  const here = plainPath(url);
  if (wins.some((c) => focusedAndVisible(c) && plainPath(c.url) === here)) return undefined;
  return showPrivate(text(d.title, NEUTRAL.title), {
    body: text(d.body, ''),
    tag: `chat-${d.conv}`,
    renotify: true,
    icon: ICON,
    data: { url, kind: 'message' },
  });
}

/** Calls known to be over, with the line their ending showed, so a ring that arrives late never rings. */
const endedCalls = new Map();
/** One call's pushes run one after another: a ring that is still reading never overwrites the ending behind it. */
const callQueue = new Map();

function inOrder(d, work) {
  const run = (callQueue.get(d.call) || Promise.resolve()).catch(() => undefined).then(() => work(d));
  callQueue.set(d.call, run);
  const forget = () => {
    if (callQueue.get(d.call) === run) callQueue.delete(d.call);
  };
  run.then(forget, forget);
  return run;
}

function showEnding(tag, e) {
  return showPrivate(e.title, { body: e.body, tag, icon: ICON, silent: true, data: { url: e.url, kind: 'ended' } });
}

async function onRing(d) {
  const url = sitePath(d.url, null);
  if (typeof d.call !== 'string' || !d.call || !url) return showNeutral();
  const wins = await siteWindows();
  if (wins.some(focusedAndVisible)) return undefined; // the page shows its own card
  const tag = `call-${d.call}`;
  // The ring came after its ending: keep the ending, quietly. The worker may have restarted since, so the notice counts too.
  const shown = (await self.registration.getNotifications({ tag })).find((n) => n.data && n.data.kind === 'ended');
  const ended = endedCalls.get(d.call) || (shown && { title: shown.title, body: shown.body, url: shown.data.url });
  if (ended) return showEnding(tag, ended);
  return showPrivate(text(d.title, NEUTRAL.title), {
    body: text(d.body, ''),
    tag,
    icon: ICON,
    requireInteraction: true,
    data: { url, kind: 'ring' },
  });
}

async function onStop(d) {
  const url = sitePath(d.url, null);
  if (typeof d.call !== 'string' || !d.call || !url) return showNeutral();
  const tag = `call-${d.call}`;
  const ending = { title: text(d.title, NEUTRAL.title), body: text(d.body, ''), url };
  endedCalls.set(d.call, ending);
  if (endedCalls.size > 50) endedCalls.delete(endedCalls.keys().next().value);
  if (d.reason !== 'missed' && (await siteWindows()).some((c) => c.visibilityState === 'visible')) {
    (await self.registration.getNotifications({ tag })).forEach((n) => n.close());
    return undefined;
  }
  return showEnding(tag, ending);
}

self.addEventListener('push', (event) => {
  const d = readPayload(event);
  let work;
  if (!d) work = showNeutral();
  else if (d.type === 'message') work = onMessage(d);
  else if (d.type === 'ring') work = inOrder(d, onRing);
  else if (d.type === 'stop') work = inOrder(d, onStop);
  else work = showNeutral();
  // A failure still ends in something shown, because browsers penalise a push that shows nothing.
  event.waitUntil(Promise.resolve(work).catch(() => showNeutral().catch(() => undefined)));
});

/**
 * Asks an open tab to go to the path without a reload. False when it declines (a live session, an unsaved story) or has
 * nobody listening (an older build, a static page). Asked before focusing: a click allows one focus or one new window.
 */
function tabGoes(client, path) {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => done(false), 300);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      port1.close();
      done(e.data === true);
    };
    client.postMessage({ type: 'cp-open', url: path }, [port2]);
  });
}

/** Opens the path: focus a tab already there, else move an open tab that agrees, else open a new one. */
async function openPath(path) {
  const wins = await siteWindows();
  const same = wins.find((c) => plainPath(c.url) === plainPath(path));
  if (same && 'focus' in same) return same.focus();
  // One at a time, so only one tab moves; three at most and briefly, because a click may open a
  // window only for about a second (Firefox).
  for (const c of wins.slice(0, 3)) {
    if ('focus' in c && (await tabGoes(c, path))) return c.focus();
  }
  return self.clients.openWindow ? self.clients.openWindow(path) : undefined;
}

self.addEventListener('notificationclick', (event) => {
  const tag = event.notification.tag || '';
  const data = event.notification.data || {};
  const mine = tag.startsWith('chat-') || (tag.startsWith('call-') && data.kind === 'ended');
  if (!mine) return;
  event.notification.close();
  event.waitUntil(openPath(sitePath(data.url, NEUTRAL.url)));
});

// 'pushsubscriptionchange': nothing can be authenticated from the worker, so nothing is done here.
// The page registers again at the next visit.
