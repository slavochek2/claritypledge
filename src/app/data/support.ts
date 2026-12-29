/**
 * P1555: ClarityPledge Support's client calls. The database decides who sees Support, the limits and who may
 * read what (supabase/migrations/*_p1555_support_agent.sql); nothing here is a gate.
 */
import { t } from '@lingui/core/macro';
import { supabase } from '@/lib/supabase';
import { isStoreApp } from '@/lib/store-app';
import { speaksOfPlans, STORE_APP_PLAN_LINE } from '../../../supabase/functions/_shared/support-store-app.ts';
import { SUPPORT_LINKS, type SupportLink } from '../../../supabase/functions/_shared/support-links.generated.ts';

/** Where "Ask the team" goes, shown when a message could not be sent. The real recipient is a server setting. */
export const SUPPORT_EMAIL = 'support@claritypledge.com';
export const MAX_QUESTION_CHARS = 2000;
export const MAX_SEND_CHARS = 4000;

export type SupportRole = 'member' | 'agent' | 'sent';
export type SupportState = 'running' | 'done' | 'failed' | 'capped';
export interface SupportMessage {
  id: string;
  role: SupportRole;
  body: string;
  links: string[];
  offerTeam: boolean;
  clientId: string | null;
  state: SupportState | null;
  startedAt: string | null;
  createdAt: string;
}

interface SupportRow {
  id: string; role: SupportRole; body: string; links: string[] | null; offer_team: boolean; client_id?: string | null;
  state: SupportState | null; started_at?: string | null; created_at: string;
}

const toMessage = (r: SupportRow): SupportMessage => ({
  id: r.id, role: r.role, body: r.body, links: r.links ?? [], offerTeam: r.offer_team, clientId: r.client_id ?? null,
  state: r.state, startedAt: r.started_at ?? null, createdAt: r.created_at,
});

/** The member's newest 200 messages, oldest first. */
export async function listSupportMessages(): Promise<SupportMessage[]> {
  const { data, error } = await supabase
    .from('support_messages')
    .select('id, role, body, links, offer_team, client_id, state, started_at, created_at')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(200);
  if (error) throw new Error(`support chat failed: ${error.message}`);
  return ((data ?? []) as SupportRow[]).map(toMessage).reverse();
}

async function call(body: Record<string, unknown>): Promise<{ status: number; state: string }> {
  const { data, error } = await supabase.functions.invoke('support-agent', { body });
  if (!error) return { status: 200, state: String((data as { state?: unknown } | null)?.state ?? '') };
  const response = (error as { context?: Response }).context;
  if (!response || typeof response.status !== 'number') return { status: 0, state: '' };
  let parsed: { state?: unknown; code?: unknown } = {};
  try {
    parsed = (await response.clone().json()) as typeof parsed;
  } catch {
    /* not JSON */
  }
  return { status: response.status, state: String(parsed.state ?? parsed.code ?? '') };
}

export type AskResult = 'done' | 'running' | 'capped' | 'disabled' | 'terms' | 'failed';

/** One question. The same id twice never asks twice, and a failed one is tried again with it. */
export async function askSupport(clientId: string, text: string): Promise<AskResult> {
  const { state } = await call({ ask: { client_id: clientId, text }, ...(isStoreApp() ? { in_app: true } : {}) });
  if (state === 'TERMS_NOT_ACCEPTED') return 'terms';
  return (['done', 'running', 'capped', 'disabled'] as const).find((s) => s === state) ?? 'failed';
}

export type SendResult = 'sent' | 'sending' | 'capped' | 'failed';

/** "Ask the team": one email per id, however often it is called. */
export async function sendToTeam(clientId: string, text: string): Promise<SendResult> {
  const { state } = await call({ send: { client_id: clientId, text } });
  return (['sent', 'sending', 'capped'] as const).find((s) => s === state) ?? 'failed';
}

/** The links an answer may show here. The store app never gets a way to the plans, also on old answers (P1738). */
export function answerLinks(ids: readonly string[]): SupportLink[] {
  const store = isStoreApp();
  return ids.flatMap((id) => {
    const link = Object.hasOwn(SUPPORT_LINKS, id) ? SUPPORT_LINKS[id] : undefined;
    return link && !(store && link.to.startsWith('/pricing')) ? [link] : [];
  });
}

/** An answer's words here. In the store app one that speaks of plans, also an old one from a browser, is the approved line (P1897). */
export const answerWords = (body: string, links: readonly string[]): string =>
  (isStoreApp() && speaksOfPlans(body, links) ? STORE_APP_PLAN_LINE : body);

/** What the team form starts with: the unsent draft, else the last thing asked, else nothing. */
export function teamPrefill(draft: string, messages: readonly SupportMessage[]): string {
  return draft.trim() || ([...messages].reverse().find((m) => m.role === 'member')?.body ?? '');
}

// ── The team's side (admin only; the database refuses everyone else) ─────────
export interface AdminSupportChat {
  ownerId: string; name: string; questions: number; unanswered: number; askedTeam: number; lastAt: string;
}

export async function listAdminSupportChats(): Promise<AdminSupportChat[] | null> {
  const { data, error } = await supabase.rpc('admin_support_chats');
  if (error) return null;
  return ((data ?? []) as Array<{ owner_id: string; name: string | null; questions: number; unanswered: number; asked_team: number; last_at: string }>)
    .map((r) => ({ ownerId: r.owner_id, name: r.name || t`No name`, questions: r.questions, unanswered: r.unanswered, askedTeam: r.asked_team, lastAt: r.last_at }));
}

/** Opens one chat. The database records who opened it in the same step. */
export async function openAdminSupportChat(ownerId: string): Promise<SupportMessage[] | null> {
  const { data, error } = await supabase.rpc('admin_support_chat', { p_owner: ownerId });
  return error ? null : ((data ?? []) as SupportRow[]).map(toMessage);
}
