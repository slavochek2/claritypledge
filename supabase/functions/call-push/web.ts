// P1812: everything call-push does for browsers (Web Push), and the message pushes, which P1930 also sends to phones. handler.ts owns the request, the phones and the calls.
import { type AlertItem, isFirstContact, previewFor, safeText, shownName, truncateCodePoints } from '../_shared/message-alert-email.ts';

export type SendOutcome = 'sent' | 'unregistered' | 'failed';

/** One browser registration, as the database returns it. */
export interface WebDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WebSendOpts {
  ttlSeconds: number;
  urgency: 'high' | 'normal';
  topic?: string;
}

/** The browser sender (makeWebPush's result). Never throws. */
export interface WebSender {
  /** False when the two halves of the key pair do not belong together: nothing it sends would be accepted. */
  ready?: () => Promise<boolean>;
  send: (device: WebDevice, payload: object, opts: WebSendOpts) => Promise<SendOutcome>;
}

/** Every user-visible string of the browser pushes, in one place. */
export const WEB_COPY = {
  ringTitle: (name: string) => `${name} is calling you`, // [copy]
  ringBody: 'Open ClarityPledge to answer', // [copy]
  missedTitle: (name: string) => `Missed call from ${name}`, // [copy]
  answeredTitle: 'Answered on another device', // [copy]
  declinedTitle: 'Call declined', // [copy]
  endedTitle: 'Call ended', // [copy]
  stopBody: '', // [copy]
  firstContactBody: 'Sent you a first message', // [copy]
  moreSuffix: (n: number) => ` (+${n} more)`, // [copy]
  groupFallback: 'your group', // [copy]
  eventFallback: 'your event', // [copy]
  titleJoin: ' · ', // [copy]
} as const;

/** What this module needs from the handler's dependencies. */
export interface WebDeps {
  /** Browser sender; null when the VAPID settings are missing (ring and stop then act as before, messages answer 503). */
  web?: WebSender | null;
  /** One Firebase message to one phone. Never throws. */
  send: (token: string, data: Record<string, string>, ttlSeconds: number) => Promise<SendOutcome>;
  /** Service-role RPC. Throws on error. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  log: (line: string) => void;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function devicesOf(raw: unknown): WebDevice[] {
  if (!Array.isArray(raw)) return [];
  const out: WebDevice[] = [];
  for (const d of raw) {
    const r = d as Record<string, unknown> | null;
    if (r && typeof r.endpoint === 'string' && typeof r.p256dh === 'string' && typeof r.auth === 'string') {
      out.push({ endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth });
    }
  }
  return out;
}

/** Runs the tasks with at most `limit` in flight. Tasks must not throw. */
async function pool(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

/**
 * The arithmetic of one run (the schedule's request waits 60 s): a claim is at most 10 people's chats of at most 10
 * browsers, 20 sends at once, 5 s each (web-push.ts), so 25 s at worst. No claim starts after 20 s: 45 s at worst.
 * P1930: at most 10 phones each, sent beside the browsers with the same limits (fcm.ts), plus one 5 s token mint: 50 s at worst.
 * What is not claimed stays due for the next minute.
 */
const WEB_CONCURRENCY = 20;
export const CLAIM_SIZE = 10;
export const CLAIM_UNTIL_MS = 20_000;
/** Short on purpose: a push held for a sleeping device would still be shown after a block, a mute or a sign-out elsewhere. Email follows anyway. */
export const MESSAGE_TTL_SECONDS = 600;

export interface WebJob {
  device: WebDevice;
  payload: object;
  opts: WebSendOpts;
}

/** Sends every job. A throwing sender counts as failed; addresses that are gone are dropped in one request. Never throws. */
export async function webFanOut(deps: WebDeps, jobs: WebJob[]) {
  const r = { sent: 0, failed: 0, dropped: 0 };
  const web = deps.web;
  if (!web) return r;
  const gone = new Set<string>();
  await pool(jobs.map((j) => async () => {
    let out: SendOutcome;
    try {
      out = await web.send(j.device, j.payload, j.opts);
    } catch {
      out = 'failed';
    }
    if (out === 'sent') r.sent++;
    else if (out === 'unregistered') {
      r.dropped++;
      gone.add(j.device.endpoint);
    } else r.failed++;
  }), WEB_CONCURRENCY);
  if (gone.size) {
    try {
      await deps.rpc('web_push_drop', { p_endpoints: [...gone] });
    } catch {
      // the next send finds them unregistered again
    }
  }
  return r;
}

interface PhoneJob {
  token: string;
  data: Record<string, string>;
}

/** P1930: message pushes to phones, beside the browsers. Phones Google no longer knows are dropped in one request. Never throws. */
async function phoneFanOut(deps: WebDeps, jobs: PhoneJob[]) {
  const r = { sent: 0, failed: 0, dropped: 0 };
  const gone = new Set<string>();
  await pool(jobs.map((j) => async () => {
    try {
      const out = await deps.send(j.token, j.data, MESSAGE_TTL_SECONDS);
      if (out === 'sent') r.sent++;
      else if (out === 'unregistered') {
        r.dropped++;
        gone.add(j.token);
      } else r.failed++;
    } catch {
      r.failed++;
    }
  }), WEB_CONCURRENCY);
  if (gone.size) await deps.rpc('message_push_drop_phones', { p_tokens: [...gone] }).catch(() => undefined); // else the next send finds them gone again
  return r;
}

export const noDashes = (id: string) => id.replace(/-/g, '');

function alertItemOf(raw: Record<string, unknown>): AlertItem | null {
  const s = (v: unknown) => (typeof v === 'string' ? v : null);
  const conversation_id = s(raw.conversation_id);
  if (!conversation_id || !UUID.test(conversation_id)) return null;
  return {
    conversation_id,
    conversation_kind: s(raw.conversation_kind) ?? '',
    conversation_title: s(raw.conversation_title),
    event_title: s(raw.event_title),
    dm_other_name: null,
    author_id: s(raw.author_id),
    author_name: s(raw.author_name),
    trigger: 'direct',
    body: s(raw.body),
    forward_body: s(raw.forward_body),
    attachment_kind: s(raw.attachment_kind),
    is_voice: raw.is_voice === true,
    recipient_wrote_here: typeof raw.recipient_wrote_here === 'boolean' ? raw.recipient_wrote_here : null,
  };
}

/** The title and body of one message push. Pure. */
export function messageCopy(item: AlertItem, count: number): { title: string; body: string } {
  const name = shownName(item.author_name);
  const chat = item.conversation_kind === 'event'
    ? truncateCodePoints(safeText(item.event_title ?? ''), 60) || WEB_COPY.eventFallback
    : truncateCodePoints(safeText(item.conversation_title ?? ''), 60) || WEB_COPY.groupFallback;
  const title = item.conversation_kind === 'dm' ? name : `${name}${WEB_COPY.titleJoin}${chat}`;
  const first = isFirstContact(item) ? WEB_COPY.firstContactBody : previewFor(item);
  return { title, body: count > 1 ? first + WEB_COPY.moreSuffix(count - 1) : first };
}

function jobsOf(row: Record<string, unknown>): { web: WebJob[]; phones: PhoneJob[] } {
  const item = row && typeof row === 'object' ? alertItemOf(row) : null;
  if (!item) return { web: [], phones: [] };
  const count = typeof row.count === 'number' && Number.isFinite(row.count) ? Math.floor(row.count) : 1;
  const copy = messageCopy(item, count);
  const payload = { type: 'message', conv: item.conversation_id, ...copy, url: `/chats/c/${item.conversation_id}` };
  const opts: WebSendOpts = { ttlSeconds: MESSAGE_TTL_SECONDS, urgency: 'high', topic: noDashes(item.conversation_id) };
  // P1930: the app shows it only for the account it names, and builds the chat's address itself.
  const account = typeof row.for === 'string' && UUID.test(row.for) ? row.for : null;
  const tokens = account && Array.isArray(row.phones) ? row.phones.filter((t): t is string => typeof t === 'string' && t.length > 0) : [];
  return {
    web: devicesOf(row.web).map((device) => ({ device, payload, opts })),
    phones: tokens.map((token) => ({ token, data: { type: 'message', conv: item.conversation_id, for: account as string, ...copy } })),
  };
}

/**
 * Claim what is due (the database marks it pushed) and send it, a small claim at a time, so a slow push service or a
 * block in the meantime can affect only the claim in hand. Only called with a browser sender: a claim without one would lose the pushes.
 */
export async function messages(deps: WebDeps, clock: () => number = Date.now): Promise<{ items: number; devices: number; sent: number }> {
  const started = clock();
  const t = { items: 0, devices: 0, sent: 0, failed: 0, dropped: 0 };
  do {
    const claimed = await deps.rpc('message_push_claim', { p_limit: CLAIM_SIZE });
    const rows = Array.isArray(claimed) ? claimed as Record<string, unknown>[] : [];
    const perRow = rows.map(jobsOf).filter((jobs) => jobs.web.length + jobs.phones.length);
    const web = perRow.flatMap((j) => j.web);
    const phones = perRow.flatMap((j) => j.phones);
    const [w, p] = await Promise.all([webFanOut(deps, web), phoneFanOut(deps, phones)]);
    t.items += perRow.length;
    t.devices += web.length + phones.length;
    t.sent += w.sent + p.sent;
    t.failed += w.failed + p.failed;
    t.dropped += w.dropped + p.dropped;
    if (rows.length < CLAIM_SIZE) break;
  } while (clock() - started < CLAIM_UNTIL_MS);
  deps.log(`call-push messages: items=${t.items} devices=${t.devices} sent=${t.sent} failed=${t.failed} dropped=${t.dropped}`);
  return { items: t.items, devices: t.devices, sent: t.sent };
}
