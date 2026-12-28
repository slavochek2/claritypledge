/** P1748: wiring for the meeting-invite handler (handler.ts says what each action does and why). */
import { createClient } from '@supabase/supabase-js';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { isHeldAccount } from '../_shared/guest.ts';
import { hashTicket, newTicket } from '../_shared/event-links.ts';
import { sendEmail } from '../_shared/email-helpers.ts';
import { linkBaseFor } from '../_shared/link-base.ts';
import { setPendingTermsAcceptance } from '../_shared/pending-terms.ts';
import { isCurrentTermsVersion } from '../_shared/terms-version.ts';
import { resetUnconfirmedAccount } from '../_shared/unconfirmed-account.ts';
import { buildMeetingInvite } from './email.ts';
import { createHandler } from './handler.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const AVATAR_COLORS = ['#0044CC', '#002B5C', '#FFD700', '#FF6B6B', '#4ECDC4'];

const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const avatarColor = () => AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

Deno.serve((req: Request) =>
  createHandler({
    corsHeaders: buildCorsHeaders(req),
    appUrl: linkBaseFor(req),
    getUserId: async (token) => {
      const { data: { user }, error } = await anon.auth.getUser(token);
      // P1809: a guest invites nobody, so counts as not signed in here; opening an emailed invite needs no sign-in and still works.
      return error || !user || isHeldAccount(user) ? null : user.id;
    },
    rpc: async (fn, args) => {
      const { data, error } = await service.rpc(fn, args);
      return { data, error: error ? { code: error.code, message: error.message } : null };
    },
    hashTicket,
    newTicket,
    isCurrentTermsVersion,
    findAccount: async (email) => {
      const { data } = await service.rpc('get_auth_user_by_email', { p_email: email });
      const row = (data as Array<{ id: string; email: string }> | null)?.[0];
      return row && row.email.trim().toLowerCase() === email ? { id: row.id } : null;
    },
    createAccount: async (email, name) => {
      const { data, error } = await service.auth.admin.createUser({
        email, email_confirm: false, user_metadata: { name, avatar_color: avatarColor() },
      });
      if (error || !data.user) {
        console.error('meeting-invite: createUser failed:', error?.message);
        return null;
      }
      return { id: data.user.id };
    },
    resetUnconfirmed: (userId, name) => resetUnconfirmedAccount(service, userId, { name, avatar_color: avatarColor() }),
    setPendingTerms: (userId, version) => setPendingTermsAcceptance(service, userId, version),
    mintSignIn: async (email) => {
      const { data, error } = await service.auth.admin.generateLink({ type: 'magiclink', email });
      if (error || !data?.properties?.hashed_token) {
        console.error('meeting-invite: generateLink failed:', error?.message ?? 'no hashed_token');
        return null;
      }
      return data.properties.hashed_token;
    },
    // people: 0 = the sweep saw everyone leave; null = the call just started and has not been counted yet.
    isCallLive: async (conversationId) => {
      const { data, error } = await service.from('chat_calls').select('id')
        .eq('conversation_id', conversationId).is('ended_at', null).gt('ends_at', new Date().toISOString())
        .or('people.is.null,people.gt.0').limit(1);
      if (error) throw new Error(error.message);
      return data.length > 0;
    },
    sendInvite: async ({ to, hostName, meetingName, url, live }) => {
      const mail = buildMeetingInvite(hostName, url, live, meetingName);
      return (await sendEmail({ to, ...mail, kind: 'meeting_invite' })) !== null;
    },
    forgetInvite: async (tokenHash) => {
      await service.from('chat_circle_invites').delete().eq('token_hash', tokenHash);
    },
  })(req)
);
