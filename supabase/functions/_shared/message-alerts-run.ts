/**
 * P1810: the scheduled pass. Dependencies are injected so every branch is testable.
 * Logs ids and counts only, never message text or email addresses.
 */
import { type AlertEnvelope, type AlertItem, buildMessageAlertEmail } from './message-alert-email.ts';
import type { AlertSendOutcome } from './message-alert-send.ts';

export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

export interface RunDeps {
  rpc: Rpc;
  send: (input: {
    profileId: string;
    to: string;
    subject: string;
    html: string;
    text: string;
    fromName: string;
    chatIds: string[];
  }) => Promise<AlertSendOutcome>;
  isProd: boolean;
  testRecipients: string[];
  now: Date;
  linkBase: string;
  log: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface RunCounts {
  due: number;
  claimed: number;
  sent: number;
  cancelled: number;
  rejected: number;
  unknown: number;
  errors: number;
}

type Envelope = AlertEnvelope & { email_id: string; to_email: string; profile_id: string };

type Row = Record<string, unknown>;
const rows = (d: unknown): Row[] => (Array.isArray(d) ? d as Row[] : d ? [d as Row] : []);
const idOf = (r: Row) => String(r.email_id ?? Object.values(r)[0]);

/** Calls one RPC; a database error becomes a throw so each caller decides what it means. */
async function call(rpc: Rpc, fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}

/** Emails to (re)try: due retries and stale claims from pass_start, then one new claim per due person. */
async function collectEmailIds(deps: RunDeps, counts: RunCounts, nowIso: string): Promise<string[]> {
  const { rpc, log } = deps;
  const ids: string[] = [];
  try {
    for (const r of rows(await call(rpc, 'message_alerts_pass_start', { p_now: nowIso }))) ids.push(idOf(r));
  } catch (err) {
    counts.errors++;
    log('pass_start failed', { error: (err as Error).message });
  }
  let due: Row[] = [];
  try {
    due = rows(await call(rpc, 'message_alerts_due', { p_now: nowIso }));
  } catch (err) {
    counts.errors++;
    log('due failed', { error: (err as Error).message });
  }
  counts.due = due.length;
  for (const d of due) {
    const profileId = String(d.profile_id);
    try {
      const claim = rows(await call(rpc, 'message_alert_claim', { p_profile: profileId, p_now: nowIso }))[0];
      if (claim && claim.email_id) {
        counts.claimed++;
        ids.push(String(claim.email_id));
      }
    } catch (err) {
      // A cap that cannot be checked means: do not send.
      counts.errors++;
      log('claim failed', { profile_id: profileId, error: (err as Error).message });
    }
  }
  return ids;
}

/** Writes the provider's answer back. 'unknown' (the request may have arrived) is never retried. */
async function recordOutcome(rpc: Rpc, id: string, result: AlertSendOutcome, counts: RunCounts, nowIso: string) {
  switch (result.outcome) {
    case 'sent':
      await call(rpc, 'message_alert_finish', { p_email: id, p_outcome: 'sent', p_provider_id: result.providerId, p_error: null, p_now: nowIso });
      counts.sent++;
      break;
    case 'stopped':
      await call(rpc, 'message_alert_cancel', { p_email: id, p_reason: 'person stopped message emails' });
      counts.cancelled++;
      break;
    case 'rejected':
      await call(rpc, 'message_alert_finish', { p_email: id, p_outcome: 'rejected', p_provider_id: null, p_error: result.error, p_now: nowIso });
      counts.rejected++;
      break;
    case 'unknown':
      await call(rpc, 'message_alert_finish', { p_email: id, p_outcome: 'unknown', p_provider_id: null, p_error: result.error, p_now: nowIso });
      counts.unknown++;
      break;
  }
}

/** One email: allowlist, hand-over re-check, live items, build, send, record. */
async function processEmail(id: string, deps: RunDeps, allow: Set<string>, counts: RunCounts, nowIso: string) {
  const { rpc, send, isProd, linkBase, log } = deps;
  const env = rows(await call(rpc, 'message_alert_email_envelope', { p_email: id }))[0] as unknown as Envelope | undefined;
  if (!env) return;
  if (!isProd && !allow.has(String(env.to_email).toLowerCase())) {
    await call(rpc, 'message_alert_cancel', { p_email: id, p_reason: 'non-production: recipient not on the test allowlist' });
    counts.cancelled++;
    log('cancelled non-allowlisted', { email_id: id });
    return;
  }
  if ((await call(rpc, 'message_alert_begin_send', { p_email: id, p_now: nowIso })) !== true) return;
  const items = rows(await call(rpc, 'message_alert_email_items_live', { p_email: id })) as unknown as AlertItem[];
  if (items.length === 0) {
    await call(rpc, 'message_alert_cancel', { p_email: id, p_reason: 'nothing left to show' });
    counts.cancelled++;
    return;
  }
  const built = buildMessageAlertEmail({ envelope: env, items, linkBase });
  let result: AlertSendOutcome;
  try {
    result = await send({
      profileId: env.profile_id, to: env.to_email, subject: built.subject, html: built.html,
      text: built.text, fromName: built.fromName, chatIds: built.chatIds,
    });
  } catch (err) {
    result = { outcome: 'unknown', error: (err as Error).message };
  }
  await recordOutcome(rpc, id, result, counts, nowIso);
}

export async function runMessageAlerts(deps: RunDeps): Promise<RunCounts> {
  const nowIso = deps.now.toISOString();
  const counts: RunCounts = { due: 0, claimed: 0, sent: 0, cancelled: 0, rejected: 0, unknown: 0, errors: 0 };
  const allow = new Set(deps.testRecipients.map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const id of await collectEmailIds(deps, counts, nowIso)) {
    try {
      await processEmail(id, deps, allow, counts, nowIso);
    } catch (err) {
      counts.errors++;
      deps.log('email failed', { email_id: id, error: (err as Error).message });
    }
  }
  deps.log('message alerts pass complete', { ...counts });
  return counts;
}
