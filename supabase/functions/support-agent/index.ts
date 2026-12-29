/**
 * P1555: ClarityPledge Support. The request handling is in handler.ts; this file is env, clients, the
 * Gemini call and the email.
 *
 * Two secrets, both with an explicit "off" default so a project without them keeps deploying:
 *   SUPPORT_GEMINI_API_KEY  its own key with its own spend cap, never the mirror's
 *   SUPPORT_EMAIL_TO        who gets "Ask the team"; unset, sending fails and the form shows the address
 * Who sees Support and whether the AI answers are switches in the database (support_settings).
 */
import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { sendEmail } from '../_shared/email-helpers.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import { SUPPORT_MODEL } from '../_shared/support-agent.ts';
import { callerHasSupportTerms } from '../_shared/terms-gate.ts';
import { handleSupport, NOT_CONFIGURED as OFF, teamSender, type SupportDeps } from './handler.ts';
import { isHeldAccount } from '../_shared/guest.ts';
import { languagesOf } from '../_shared/push-words.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPPORT_GEMINI_API_KEY = Deno.env.get('SUPPORT_GEMINI_API_KEY') ?? OFF;
const SUPPORT_EMAIL_TO = Deno.env.get('SUPPORT_EMAIL_TO') ?? OFF;
const CALL_TIMEOUT_MS = 45_000;

const callGemini: SupportDeps['callModel'] = async (request) => {
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${SUPPORT_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': SUPPORT_GEMINI_API_KEY },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (res.ok) return { status: res.status, body: await res.json() };
    await res.body?.cancel();
    return { status: res.status, body: null };
  } catch (e) {
    console.error('support-agent: model request failed', { error: (e as Error).name });
    return { status: 0, body: null };
  }
};

Deno.serve((req: Request) => {
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const deps: SupportDeps = {
    cors: buildCorsHeaders(req),
    envReady: Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && SUPABASE_ANON_KEY),
    aiReady: SUPPORT_GEMINI_API_KEY !== OFF && SUPPORT_GEMINI_API_KEY !== '',
    appUrl: linkBaseFor(req),
    authUser: async (token) => {
      const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false } });
      const { data: { user }, error } = await anon.auth.getUser(token);
      return error || !user || isHeldAccount(user) ? null : user.id; // P1809: a meeting guest gets no support chat
    },
    hasTerms: (userId) => callerHasSupportTerms(service, userId),
    rpc: async (name, args) => await service.rpc(name, args),
    account: async (userId) => {
      const [{ data: auth }, { data: profile }] = await Promise.all([
        service.auth.admin.getUserById(userId),
        service.from('profiles').select('name').eq('id', userId).maybeSingle(),
      ]);
      const email = auth?.user?.email;
      return email ? { email, name: (profile as { name: string | null } | null)?.name ?? null } : null;
    },
    callModel: callGemini,
    languageOf: async (userId) => (await languagesOf(async (name, args) => (await service.rpc(name, args)).data, [userId]))[userId] ?? null,
    // null = not taken by the provider; SENT_NO_ID = taken, without an id
    emailTeam: teamSender(SUPPORT_EMAIL_TO, (to, email) => sendEmail({
      kind: 'support_request', to, subject: email.subject, text: email.text, html: '',
      replyTo: email.replyTo, fromName: 'ClarityPledge Support', fromLocalPart: 'support',
    })),
  };
  return handleSupport(req, deps);
});
