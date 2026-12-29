/**
 * P1810: the scheduled pass. Dependencies are injected so every branch is testable.
 * Logs ids and counts only, never message text or email addresses.
 */
import { buildCallRequestEmail } from './call-request-email.ts';
import { hashTicket, newTicket } from './event-links.ts';
import { type AlertEnvelope, type AlertItem, buildMessageAlertEmail, type BuiltAlertEmail } from './message-alert-email.ts';
import type { AlertSendOutcome } from './message-alert-send.ts';
import { buildMissedCallEmail, type MissedCall } from './missed-call-email.ts';

export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;

type Send = (input: {
  profileId: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  fromName: string;
  chatIds: string[];
}) => Promise<AlertSendOutcome>;

export interface RunDeps {
  rpc: Rpc;
  send: Send;
  /** P1946: the missed-call email, its own registered kind. */
  sendMissedCall: Send;
  /** P1946: the email to a person asked to call back, a kind of its own too. */
  sendCallRequest: Send;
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

/** P1946: decides the missed calls, then the call requests, that are due. Runs before the normal alerts are planned, so a message
 *  shown in one of these emails is not planned there too. The database answers with nothing while their switch is off. A failure
 *  stops only its own part. */
async function claimCallEmails(deps: RunDeps, fn: string, onlyEmails: string[] | null, counts: RunCounts, nowIso: string): Promise<string[]> {
  try {
    const claimed = rows(await call(deps.rpc, fn, { p_now: nowIso, p_only_emails: onlyEmails }));
    counts.claimed += claimed.length;
    return claimed.map(idOf);
  } catch (err) {
    counts.errors++;
    deps.log('call emails failed', { fn, error: (err as Error).message });
    return [];
  }
}

/** Emails to (re)try: due retries and stale claims from pass_start, the call emails, then one new claim per due person. */
async function collectEmailIds(deps: RunDeps, allow: Set<string>, counts: RunCounts, nowIso: string): Promise<string[]> {
  const { rpc, log } = deps;
  const ids: string[] = [];
  try {
    for (const r of rows(await call(rpc, 'message_alerts_pass_start', { p_now: nowIso }))) ids.push(idOf(r));
  } catch (err) {
    counts.errors++;
    log('pass_start failed', { error: (err as Error).message });
  }
  let due: Row[] = [];
  if (!deps.isProd && allow.size === 0) {
    log('no test recipients: no new claims', {});
  } else {
    const onlyEmails = deps.isProd ? null : [...allow];
    for (const fn of ['message_alert_claim_missed_calls', 'message_alert_claim_requests']) {
      ids.push(...await claimCallEmails(deps, fn, onlyEmails, counts, nowIso));
    }
    try {
      due = rows(await call(rpc, 'message_alerts_due', { p_now: nowIso, p_only_emails: onlyEmails }));
    } catch (err) {
      counts.errors++;
      log('due failed', { error: (err as Error).message });
    }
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
type FinishOutcome = 'sent' | 'rejected' | 'unknown' | 'not_sent';

/** What message_alert_finish must answer for each outcome; anything else (incl. null) means it was not recorded. */
const FINISH_ANSWERS: Record<FinishOutcome, { answers: string[]; count: keyof RunCounts }> = {
  sent: { answers: ['sent'], count: 'sent' },
  rejected: { answers: ['retry', 'failed'], count: 'rejected' },
  unknown: { answers: ['unknown'], count: 'unknown' },
  not_sent: { answers: ['cancelled'], count: 'cancelled' },
};

/** Calls message_alert_finish and counts the outcome only when the server confirms it. */
async function finishEmail(
  deps: RunDeps, id: string, outcome: FinishOutcome, extra: { providerId?: string | null; error?: string | null },
  counts: RunCounts, nowIso: string,
) {
  const answer = await call(deps.rpc, 'message_alert_finish', {
    p_email: id, p_outcome: outcome, p_provider_id: extra.providerId ?? null, p_error: extra.error ?? null, p_now: nowIso,
  });
  const spec = FINISH_ANSWERS[outcome];
  if (typeof answer === 'string' && spec.answers.includes(answer)) {
    counts[spec.count]++;
    return;
  }
  counts.errors++;
  deps.log('finish not recorded', { email_id: id, outcome });
}

/** Writes the provider's answer back. 'unknown' (the request may have arrived) is never retried. */
async function recordOutcome(deps: RunDeps, id: string, result: AlertSendOutcome, counts: RunCounts, nowIso: string) {
  switch (result.outcome) {
    case 'sent':
      return finishEmail(deps, id, 'sent', { providerId: result.providerId }, counts, nowIso);
    case 'stopped':
      return finishEmail(deps, id, 'not_sent', { error: 'person stopped message emails' }, counts, nowIso);
    case 'rejected':
      return finishEmail(deps, id, 'rejected', { error: result.error }, counts, nowIso);
    case 'unknown':
      return finishEmail(deps, id, 'unknown', { error: result.error }, counts, nowIso);
  }
}

/** Why this address is not mailed, or null. P1809: a member with no email (a guest) is never mailed, nor an address like "null". */
function refusedRecipient(to: unknown, isProd: boolean, allow: Set<string>): string | null {
  if (typeof to !== 'string' || !to.trim()) return 'recipient has no email address';
  return !isProd && !allow.has(to.toLowerCase()) ? 'non-production: recipient not on the test allowlist' : null;
}

/** P1946: files a sign-in ticket for a request's email; null when it could not be filed, and the email goes out with the plain link. */
async function signInTicket(id: string, to: string, { rpc, log }: RunDeps): Promise<string | null> {
  try {
    const ticket = newTicket();
    if ((await call(rpc, 'chat_call_request_link_add', { p_email: id, p_token_hash: await hashTicket(ticket), p_to: to })) === true) return ticket;
    log('no sign-in ticket', { email_id: id });
  } catch (err) {
    log('no sign-in ticket', { email_id: id, error: (err as Error).message });
  }
  return null;
}

/** What the email says now, or null when nothing is left to say. A missed-call email needs a call, a request's
 *  email that request, a normal one a message. */
async function buildEmail(id: string, env: Envelope, deps: RunDeps, nowIso: string): Promise<BuiltAlertEmail | null> {
  const { rpc, linkBase } = deps;
  const missed = env.cadence === 'missed_call';
  const calls = missed ? rows(await call(rpc, 'message_alert_missed_calls_live', { p_email: id, p_now: nowIso })) as unknown as MissedCall[] : [];
  const items = rows(await call(rpc, 'message_alert_email_items_live', { p_email: id })) as unknown as AlertItem[];
  if (missed) return calls.length === 0 ? null : buildMissedCallEmail({ envelope: env, calls, items, linkBase });
  if (env.cadence === 'call_request') {
    const live = rows(await call(rpc, 'message_alert_request_live', { p_email: id }))[0]?.message_id;
    const request = live ? items.find((i) => i.message_id === live) : undefined;
    return request ? buildCallRequestEmail({ envelope: env, request, items, linkBase, ticket: await signInTicket(id, env.to_email, deps) }) : null;
  }
  return items.length === 0 ? null : buildMessageAlertEmail({ envelope: env, items, linkBase });
}

/** One email: allowlist, hand-over re-check, live items, build, send, record. */
async function processEmail(id: string, deps: RunDeps, allow: Set<string>, counts: RunCounts, nowIso: string) {
  const { rpc, isProd, log } = deps;
  const env = rows(await call(rpc, 'message_alert_email_envelope', { p_email: id }))[0] as unknown as Envelope | undefined;
  if (!env) return;
  const refused = refusedRecipient(env.to_email, isProd, allow);
  if (refused) {
    await call(rpc, 'message_alert_cancel', { p_email: id, p_reason: refused });
    counts.cancelled++;
    log('cancelled', { email_id: id, reason: refused });
    return;
  }
  if ((await call(rpc, 'message_alert_begin_send', { p_email: id, p_now: nowIso })) !== true) return;
  let built: BuiltAlertEmail | null;
  try {
    built = await buildEmail(id, env, deps, nowIso);
  } catch {
    // Nothing was handed to the provider: release the email instead of leaving it 'sending'.
    counts.errors++;
    log('failed before hand-over', { email_id: id });
    await finishEmail(deps, id, 'not_sent', { error: 'failed before hand-over' }, counts, nowIso);
    return;
  }
  if (!built) {
    await finishEmail(deps, id, 'not_sent', { error: 'nothing left to show' }, counts, nowIso);
    return;
  }
  let result: AlertSendOutcome;
  try {
    const send = { missed_call: deps.sendMissedCall, call_request: deps.sendCallRequest }[env.cadence ?? ''] ?? deps.send;
    result = await send({
      profileId: env.profile_id, to: env.to_email, subject: built.subject, html: built.html,
      text: built.text, fromName: built.fromName, chatIds: built.chatIds,
    });
  } catch (err) {
    result = { outcome: 'unknown', error: (err as Error).message };
  }
  await recordOutcome(deps, id, result, counts, nowIso);
}

export async function runMessageAlerts(deps: RunDeps): Promise<RunCounts> {
  const nowIso = deps.now.toISOString();
  const counts: RunCounts = { due: 0, claimed: 0, sent: 0, cancelled: 0, rejected: 0, unknown: 0, errors: 0 };
  const allow = new Set(deps.testRecipients.map((s) => s.trim().toLowerCase()).filter(Boolean));
  for (const id of await collectEmailIds(deps, allow, counts, nowIso)) {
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
