/**
 * @file meeting-service.ts
 * @description P1748: meeting chats (chat kind 'circle'). Every call goes through a server function that decides
 * who may do what (supabase/migrations/20261208135956_p1748_meeting_chats.sql); the email invite goes through the
 * `meeting-invite` edge function. Nothing here decides access.
 */
import { FunctionsHttpError, type PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { logDbError, throwDbError } from './db-error-logger';

/** What the link page shows (circle_peek / circle_ask). */
export type MeetingLinkState = 'member' | 'can_ask' | 'waiting' | 'declined' | 'full' | 'gone';

export interface MeetingHost {
  name: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  hasPledged: boolean;
}

export interface MeetingPeek {
  state: MeetingLinkState;
  /** Set only for a member. */
  conversationId: string | null;
  host: MeetingHost | null;
}

export interface MeetingInfo {
  code: string | null;
  isHost: boolean;
  members: number;
  cap: number;
}

export interface WaitingPerson {
  profileId: string;
  name: string | null;
  avatarUrl: string | null;
  avatarColor: string | null;
  hasPledged: boolean;
  requestedAt: string;
  /** P1809: a held account (a guest who has not signed up). */
  isGuest?: boolean;
}

/** circle_let_in: ok · blocked (a block with a member; show only "{name} can't join") · full · gone (no such wait). */
export type LetInResult = 'ok' | 'blocked' | 'full' | 'gone';

export type InviteSendResult = 'sent' | 'not_allowed' | 'full' | 'too_many' | 'bad_email' | 'failed';

export interface InvitePeek {
  state: 'ok' | 'used' | 'expired' | 'gone' | 'restricted';
  /** Where to go when the state is not 'ok' (normal sign-in, back to the meeting). */
  to: string | null;
  email: string | null;
  hasAccount: boolean;
  host: MeetingHost | null;
}

/** The link people open, on this origin. */
export function meetingUrl(code: string, origin: string = window.location.origin): string {
  return `${origin}/m/${encodeURIComponent(code)}`;
}

/** The meeting chat link code shape (circle_create: 16 random bytes, base64url). */
export const MEETING_CODE_RE = /^[A-Za-z0-9_-]{22}$/;

function fail(what: string, error: PostgrestError): never {
  throwDbError(`meeting-service.${what}`, error, "Couldn't reach the meeting. Please try again.");
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function hostFrom(row: Record<string, unknown>): MeetingHost {
  return {
    name: str(row.host_name ?? row.hostName),
    avatarUrl: str(row.host_avatar_url ?? row.hostAvatarUrl),
    avatarColor: str(row.host_avatar_color ?? row.hostAvatarColor),
    hasPledged: Boolean(row.host_has_pledged ?? row.hostHasPledged),
  };
}

/** `title`: the name the host typed (P1947). Blank sends none, and the server works the default out on every read. */
export async function createMeeting(title: string): Promise<{ conversationId: string; code: string }> {
  const { data, error } = await supabase.rpc('circle_create', { p_title: title.trim() || null });
  if (error) fail('circle_create', error);
  const row = data as { conversation_id: string; code: string };
  return { conversationId: row.conversation_id, code: row.code };
}

export async function getMeetingInfo(conversationId: string): Promise<MeetingInfo> {
  const { data, error } = await supabase.rpc('circle_info', { p_conversation: conversationId });
  if (error) fail('circle_info', error);
  const row = data as { code: string | null; is_host: boolean; members: number; cap: number };
  return { code: row.code, isHost: row.is_host, members: row.members, cap: row.cap };
}

/** Host only: a new link; the old one stops working and people the host declined may ask again. */
export async function makeNewMeetingLink(conversationId: string): Promise<string> {
  const { data, error } = await supabase.rpc('circle_new_link', { p_conversation: conversationId });
  if (error) fail('circle_new_link', error);
  return data as string;
}

function toPeek(data: unknown): MeetingPeek {
  const row = (data ?? {}) as Record<string, unknown>;
  const state = (str(row.state) ?? 'gone') as MeetingLinkState;
  return { state, conversationId: str(row.conversation_id), host: state === 'gone' ? null : hostFrom(row) };
}

// Read every 4 s while someone waits, so reported as the waiting list below is (P1730): once per link per page load.
const reportedPeekFailures = new Set<string>();

export async function peekMeeting(code: string): Promise<MeetingPeek> {
  const { data, error } = await supabase.rpc('circle_peek', { p_code: code });
  if (error) {
    if (!reportedPeekFailures.has(code) && logDbError('meeting-service.circle_peek', error)) reportedPeekFailures.add(code);
    throw new Error("Couldn't reach the meeting. Please try again.");
  }
  return toPeek(data);
}

/** What a signed-out person learns from a link: whether it works, and the host's name. */
export interface MeetingDoor {
  state: 'open' | 'gone';
  hostName: string | null;
}

export async function peekDoor(code: string): Promise<MeetingDoor> {
  const { data, error } = await supabase.rpc('circle_door', { p_code: code });
  if (error) fail('circle_door', error);
  const row = (data ?? {}) as Record<string, unknown>;
  return { state: row.state === 'gone' ? 'gone' : 'open', hostName: str(row.host_name)?.trim() || null };
}

export async function askToJoin(code: string): Promise<MeetingPeek> {
  const { data, error } = await supabase.rpc('circle_ask', { p_code: code });
  if (error) fail('circle_ask', error);
  return toPeek(data);
}

export async function cancelAsk(code: string): Promise<void> {
  const { error } = await supabase.rpc('circle_cancel_ask', { p_code: code });
  if (error) fail('circle_cancel_ask', error);
}

// P1730 (decisions.md 2026-11-25): the waiting list is read on a 4 s timer, so a failure is reported once per meeting per
// page load, counted only when logDbError really reported it (/finish round 5, Codex).
const reportedWaitingFailures = new Set<string>();

/** The host's waiting list; empty for anyone else. */
export async function getWaiting(conversationId: string): Promise<WaitingPerson[]> {
  const { data, error } = await supabase.rpc('circle_waiting', { p_conversation: conversationId });
  if (error) {
    if (!reportedWaitingFailures.has(conversationId) && logDbError('meeting-service.circle_waiting', error, { conversationId })) {
      reportedWaitingFailures.add(conversationId);
    }
    throw new Error("Couldn't reach the meeting. Please try again.");
  }
  return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    profileId: String(r.profile_id),
    name: str(r.name),
    avatarUrl: str(r.avatar_url),
    avatarColor: str(r.avatar_color),
    hasPledged: Boolean(r.has_pledged),
    requestedAt: String(r.requested_at),
    isGuest: r.is_guest === true,
  }));
}

/** P1809: which members are still held accounts (guests who have not signed up). Members only; any failure is no labels. */
export async function getGuestIds(conversationId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('circle_guests', { p_conversation: conversationId });
  if (error) return [];
  return ((data ?? []) as unknown[]).map((v) => (typeof v === 'string' ? v : String((v as Record<string, unknown>)?.circle_guests ?? ''))).filter(Boolean);
}

export async function letIn(conversationId: string, profileId: string): Promise<LetInResult> {
  const { data, error } = await supabase.rpc('circle_let_in', { p_conversation: conversationId, p_profile: profileId });
  if (error) fail('circle_let_in', error);
  return data as LetInResult;
}

/** Admit all as one server batch, in the order given; it stops at the first 'full'. Any error rolls the whole batch back. */
export async function letInAll(conversationId: string, profileIds: string[]): Promise<Array<{ profile: string; result: LetInResult }>> {
  const { data, error } = await supabase.rpc('circle_let_in_all', { p_conversation: conversationId, p_profiles: profileIds });
  if (error) fail('circle_let_in_all', error);
  return (data ?? []) as Array<{ profile: string; result: LetInResult }>;
}

export async function declineAsk(conversationId: string, profileId: string): Promise<void> {
  const { error } = await supabase.rpc('circle_decline', { p_conversation: conversationId, p_profile: profileId });
  if (error) fail('circle_decline', error);
}

export async function leaveMeeting(conversationId: string): Promise<void> {
  const { error } = await supabase.rpc('circle_leave', { p_conversation: conversationId });
  if (error) fail('circle_leave', error);
}

async function errorCode(error: unknown): Promise<string | null> {
  if (!(error instanceof FunctionsHttpError)) return null;
  try {
    const body = await (error.context as Response).clone().json();
    return typeof body?.error === 'string' ? body.error : null;
  } catch {
    return null;
  }
}

/** Host only. 'sent' also for an address that will not be mailed (already a member, or a block): the host is never told which. */
export async function sendMeetingInvite(conversationId: string, email: string): Promise<InviteSendResult> {
  const { error } = await supabase.functions.invoke('meeting-invite', {
    body: { action: 'send', conversation_id: conversationId, email },
  });
  if (!error) return 'sent';
  const code = await errorCode(error);
  if (code === 'not_allowed' || code === 'full' || code === 'too_many' || code === 'bad_email') return code;
  return 'failed';
}

/** The invite page's first look: spends nothing, so a mail scanner changes nothing. */
export async function peekInvite(ticket: string): Promise<InvitePeek> {
  const { data, error } = await supabase.functions.invoke('meeting-invite', { body: { action: 'peek', t: ticket } });
  // A transport error is not "the invite is gone": throw so the page can offer Try again.
  if (error) throwDbError('meeting-service.peekInvite', error, "Couldn't reach the server. Please try again.");
  const row = (data ?? {}) as Record<string, unknown>;
  const state = (str(row.state) ?? 'gone') as InvitePeek['state'];
  return {
    state,
    to: str(row.to),
    email: str(row.email),
    hasAccount: Boolean(row.hasAccount),
    host: state === 'ok' ? hostFrom(row) : null,
  };
}

/** The press. Returns where to go next (a sign-in link into the meeting, or normal sign-in), or null on failure. */
export async function redeemInvite(ticket: string, termsVersion: string, name: string | null): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('meeting-invite', {
    body: { action: 'redeem', t: ticket, termsVersion, ...(name ? { name } : {}) },
  });
  if (error) return null;
  return str((data as Record<string, unknown> | null)?.to);
}
