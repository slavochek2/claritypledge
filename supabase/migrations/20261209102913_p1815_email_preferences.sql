-- P1815: email preferences — what a person stopped, which chats they muted, and the one-time tickets behind the
-- "Unsubscribe or choose emails" link.
-- Spec: features/p1815_email_preferences_and_mail_health.md
--
-- client-safe: three new tables only; no existing table, column, policy or grant changes, so deployed clients are
--   unaffected. Nothing reads these tables until the matching functions and settings page ship.
-- new tables: email_kind_stops, chat_alert_mutes, email_stop_tickets
--
-- email_kind_stops    one row = this person stopped this notification preference. The owner may read and delete her
--                     own rows (delete = turn the switch back on). No INSERT policy: stopping goes through the edge
--                     functions, which also cancel the mail already queued at the provider.
-- chat_alert_mutes    one row = this person muted alerts for this chat (P1810 reads it when it sends). The owner may
--                     read, delete, and insert her own rows for chats she can access.
-- email_stop_tickets  opaque ticket behind a stop link. Only sha256(ticket) is stored. service_role only (RLS on,
--                     no policies): the anonymous email-stop function reads and spends it with the service key.

-- ============================================================================
-- email_kind_stops
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.email_kind_stops (
  profile_id uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  preference text        NOT NULL CHECK (preference IN ('messages', 'event_reminders')),
  stopped_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, preference)
);

ALTER TABLE public.email_kind_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_kind_stops FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.email_kind_stops TO authenticated;
GRANT ALL ON public.email_kind_stops TO service_role;

DROP POLICY IF EXISTS email_kind_stops_select_own ON public.email_kind_stops;
CREATE POLICY email_kind_stops_select_own ON public.email_kind_stops FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS email_kind_stops_delete_own ON public.email_kind_stops;
CREATE POLICY email_kind_stops_delete_own ON public.email_kind_stops FOR DELETE TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- ============================================================================
-- chat_alert_mutes
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.chat_alert_mutes (
  profile_id      uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  conversation_id uuid        NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  muted_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, conversation_id)
);

ALTER TABLE public.chat_alert_mutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.chat_alert_mutes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.chat_alert_mutes TO authenticated;
GRANT ALL ON public.chat_alert_mutes TO service_role;

DROP POLICY IF EXISTS chat_alert_mutes_select_own ON public.chat_alert_mutes;
CREATE POLICY chat_alert_mutes_select_own ON public.chat_alert_mutes FOR SELECT TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- Same membership test the chat tables' own SELECT policies use (P1512).
DROP POLICY IF EXISTS chat_alert_mutes_insert_own ON public.chat_alert_mutes;
CREATE POLICY chat_alert_mutes_insert_own ON public.chat_alert_mutes FOR INSERT TO authenticated
  WITH CHECK (
    profile_id = (SELECT auth.uid())
    AND conversation_id IN (SELECT a.conversation_id FROM public.chat_my_access() a)
  );

DROP POLICY IF EXISTS chat_alert_mutes_delete_own ON public.chat_alert_mutes;
CREATE POLICY chat_alert_mutes_delete_own ON public.chat_alert_mutes FOR DELETE TO authenticated
  USING (profile_id = (SELECT auth.uid()));

-- ============================================================================
-- email_stop_tickets
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.email_stop_tickets (
  token_hash  text        PRIMARY KEY,
  profile_id  uuid        NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  chat_ids    uuid[]      NOT NULL DEFAULT '{}',
  source_kind text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX IF NOT EXISTS idx_email_stop_tickets_expires_at ON public.email_stop_tickets (expires_at);

ALTER TABLE public.email_stop_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_stop_tickets FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.email_stop_tickets TO service_role;
