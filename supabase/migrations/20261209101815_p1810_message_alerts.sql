-- P1810 — message alerts by email.
--
-- client-safe: new tables and functions only, every one closed to anon and authenticated except
--   note_clarity_visit (new); no existing column, policy, grant or function changes, so deployed
--   clients are unaffected. The one change to an existing table is a new index on
--   chat_messages(created_at): no behaviour change; built inside the migration's transaction, so
--   chat writes wait for the build (chat_messages is small enough today for that to be brief).
--   The schedule makes no request while the kill switch is off.
-- new function: every function in this file is new; none redefines an earlier migration's. The
--   DROP FUNCTION IF EXISTS lines remove only this file's own earlier signatures (shared TEST ran
--   an earlier draft of it); on a fresh database they do nothing.
--
-- ONE rule decides who is alerted about which chat message, and when (_message_alert_candidates).
-- The channel ('email' here, 'push' in P1812) is a parameter of the rule, not a copy of it.
-- A scheduled edge function (send-message-alerts, every 5 minutes) asks message_alerts_due() who
-- is due, claims each person with message_alert_claim() (per person AND message, under a lock, so a
-- crashed or concurrent pass can never list a message twice: the P1425 lesson), re-reads the off
-- state with message_alert_begin_send() immediately before handing mail to the provider, and records
-- the outcome with message_alert_finish().
--
-- KILL SWITCH: message_alert_settings.enabled ships FALSE. While false, nothing is claimed or sent.
--
-- Built ON P1815 (email preferences), never beside it. P1815 owns, and this file only READS:
--   * email_kind_stops (profile, preference): a 'messages' row = this person stopped message alerts.
--   * chat_alert_mutes (profile, conversation): "Mute alerts" per chat, honoured by every channel.
--     Clients write it directly under P1815's RLS; the chat menu item is P1810's.
--   * the stop link and the unsubscribe page: P1815's sendEmail mints the ticket and adds the link.
-- Those tables are referenced only from plpgsql bodies, which resolve tables when they RUN, so this
-- file applies cleanly whichever of the two migrations reaches a database first.
--
-- Read state: a message is read for a person once their chat_member_state.last_read_at is at or
-- past it. manual_unread is a reminder the person set after reading, so it never makes a message
-- alertable (spec review 2026-12-09).
--
-- "Only after joining" is computed by _message_alert_joined_at, NOT by _chat_access_since alone:
-- P1817 may widen what a new member can READ, and that must never widen what they are ALERTED about.
-- Both are required: the access rule (can they read it at all) and the join time (was it written
-- after they joined).
--
-- Blocks are checked explicitly: _chat_access_since does not consult chat_blocks.

-- ============================================================================
-- 1. Tables
-- ============================================================================

-- Singleton settings + kill switch + heartbeat. Service role only.
CREATE TABLE IF NOT EXISTS public.message_alert_settings (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled               boolean NOT NULL DEFAULT false,
  -- Launch start: only messages written at or after this moment can alert. Set by
  -- message_alerts_set_enabled(true) the first time; NULL = nothing can alert (no backlog at launch).
  alerts_since          timestamptz,
  grace_minutes         integer NOT NULL DEFAULT 30  CHECK (grace_minutes BETWEEN 0 AND 1440),
  chatter_days_before   integer NOT NULL DEFAULT 7   CHECK (chatter_days_before BETWEEN 0 AND 60),
  -- The fast window: [FOUNDER DECISION, built at 3 h] before the start until the grace window ends,
  -- with its own shorter grace delay so "I'm 10 minutes late" arrives before the start.
  fast_hours_before     integer NOT NULL DEFAULT 3   CHECK (fast_hours_before BETWEEN 0 AND 168),
  fast_grace_minutes    integer NOT NULL DEFAULT 5   CHECK (fast_grace_minutes BETWEEN 0 AND 1440),
  ladder_days           integer[] NOT NULL DEFAULT '{1,3,7,14}'
                        CHECK (array_length(ladder_days, 1) BETWEEN 1 AND 10),
  fast_cooldown_minutes integer NOT NULL DEFAULT 60  CHECK (fast_cooldown_minutes BETWEEN 1 AND 1440),
  fast_max_per_window   integer NOT NULL DEFAULT 3   CHECK (fast_max_per_window BETWEEN 0 AND 20),
  -- Rolling-24h ceiling on ALL alert emails. Nullable ON PURPOSE: a NULL ceiling makes every claim
  -- raise (the caps fail closed). [FOUNDER DECISION: set below the plan's cap minus the peak day of
  -- event mail and newsletters once the plan in use is read.]
  daily_ceiling         integer CHECK (daily_ceiling IS NULL OR daily_ceiling >= 0),
  lookback_days         integer NOT NULL DEFAULT 30  CHECK (lookback_days BETWEEN 1 AND 90),
  max_attempts          integer NOT NULL DEFAULT 3   CHECK (max_attempts BETWEEN 1 AND 10),
  last_pass_at          timestamptz,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.message_alert_settings (id, daily_ceiling) VALUES (true, 60)
  ON CONFLICT (id) DO NOTHING;

-- Per-person cadence state. last_visit_at is the "response" signal (any signed-in visit).
CREATE TABLE IF NOT EXISTS public.message_alert_state (
  profile_id          uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_visit_at       timestamptz,
  last_normal_sent_at timestamptz,
  -- consecutive normal emails with no visit after them (0 = responding)
  ignored_streak      integer NOT NULL DEFAULT 0 CHECK (ignored_streak >= 0),
  paused_at           timestamptz,
  first_alert_at      timestamptz
);

-- One row per alert email. Status machine:
--   claimed -> sending -> sent
--                      -> retry  (the provider REFUSED it: a definite not-sent) -> sending ...
--                      -> failed (refused max_attempts times)
--                      -> unknown (outcome not known: a timeout, a crash. NEVER retried, so a
--                                  message is never mailed twice; P1425)
--   claimed / retry -> cancelled (kill switch, a Stop, or nothing left unread at hand-over)
CREATE TABLE IF NOT EXISTS public.message_alert_emails (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id        uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel           text NOT NULL DEFAULT 'email' CHECK (channel IN ('email')),
  cadence           text NOT NULL CHECK (cadence IN ('normal', 'fast')),
  event_id          uuid REFERENCES public.events(id) ON DELETE SET NULL,
  status            text NOT NULL DEFAULT 'claimed'
                    CHECK (status IN ('claimed', 'sending', 'sent', 'retry', 'failed', 'unknown', 'cancelled')),
  attempts          integer NOT NULL DEFAULT 0,
  next_attempt_at   timestamptz,
  attempt_started_at timestamptz,
  is_first          boolean NOT NULL DEFAULT false,
  is_paused_notice  boolean NOT NULL DEFAULT false,
  provider_id       text,
  last_error        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  sent_at           timestamptz,
  -- the person's ladder before this email was claimed, so a cancelled email can be undone exactly
  prev_last_normal_sent_at timestamptz,
  prev_ignored_streak      integer
);
-- TEST ran an earlier draft of this file: add the two columns there too (no-op on a fresh database)
ALTER TABLE public.message_alert_emails ADD COLUMN IF NOT EXISTS prev_last_normal_sent_at timestamptz;
ALTER TABLE public.message_alert_emails ADD COLUMN IF NOT EXISTS prev_ignored_streak integer;
CREATE INDEX IF NOT EXISTS message_alert_emails_profile ON public.message_alert_emails (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS message_alert_emails_created ON public.message_alert_emails (created_at);
CREATE INDEX IF NOT EXISTS message_alert_emails_pending ON public.message_alert_emails (status, next_attempt_at)
  WHERE status IN ('claimed', 'sending', 'retry');

-- The claim: one row per (person, message). The PRIMARY KEY is the at-most-once rule. Email is the
-- only channel today; phone alerts (P1812) add a channel column to this key when they are built.
CREATE TABLE IF NOT EXISTS public.message_alert_items (
  profile_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message_id      uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  email_id        uuid NOT NULL REFERENCES public.message_alert_emails(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  trigger         text NOT NULL CHECK (trigger IN ('direct', 'reply', 'mention', 'chatter')),
  PRIMARY KEY (profile_id, message_id)
);
CREATE INDEX IF NOT EXISTS message_alert_items_email ON public.message_alert_items (email_id);

-- The rule scans recent messages by time; there was no index on created_at alone.
CREATE INDEX IF NOT EXISTS chat_messages_created_at ON public.chat_messages (created_at);

ALTER TABLE public.message_alert_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_alert_state    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_alert_emails   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_alert_items    ENABLE ROW LEVEL SECURITY;
-- No policies: clients reach these only through the functions below.
REVOKE ALL ON public.message_alert_settings,
              public.message_alert_state, public.message_alert_emails, public.message_alert_items
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. The rule
-- ============================================================================

-- When p_uid joined p_conversation, for ALERT purposes. NULL = never a member.
-- Today this equals _chat_access_since; it is kept separate so P1817 (full history for new
-- members) can widen reading without widening alerts.
CREATE OR REPLACE FUNCTION public._message_alert_joined_at(p_conversation uuid, p_uid uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE c.kind
    WHEN 'dm' THEN
      CASE WHEN p_uid IS NOT NULL AND (c.dm_user_a = p_uid OR c.dm_user_b = p_uid)
           THEN '-infinity'::timestamptz END
    WHEN 'group' THEN
      (SELECT m.accepted_at FROM public.membership m
        WHERE m.org_id = c.org_id AND m.user_id = p_uid)
    WHEN 'event' THEN
      (SELECT CASE
                WHEN e.host_id = p_uid THEN '-infinity'::timestamptz
                ELSE (SELECT r.rsvped_at FROM public.event_rsvps r
                       WHERE r.event_id = e.id AND r.profile_id = p_uid
                         AND r.rsvped_at <= e.datetime + public.event_grace_interval())
              END
         FROM public.events e WHERE e.id = c.event_id)
  END
  FROM public.chat_conversations c
  WHERE c.id = p_conversation;
$$;
REVOKE ALL ON FUNCTION public._message_alert_joined_at(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Is p_uid a participant (host, or registered within the grace window) of event p_event?
CREATE OR REPLACE FUNCTION public._message_alert_event_participant(p_event uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
     WHERE e.id = p_event
       AND (e.host_id = p_uid
            OR EXISTS (SELECT 1 FROM public.event_rsvps r
                        WHERE r.event_id = e.id AND r.profile_id = p_uid
                          AND r.rsvped_at <= e.datetime + public.event_grace_interval()))
  );
$$;
REVOKE ALL ON FUNCTION public._message_alert_event_participant(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- THE RULE. Every (recipient, message) pair that is alertable on p_channel right now, regardless of
-- cadence. One row per pair: a message that is both a reply to you and event chatter is 'reply'.
--   trigger    : direct | reply | chatter   (mention joins when P1521 ships)
--   personal   : direct, reply or mention (they go before chatter, and may use the fast cadence)
--   fast_event : for a personal item, the event whose event window is open now and makes it
--                fast-eligible: the item is in that event's chat, or it is a direct message
--                between two participants of that event. NULL otherwise.
-- p_profile: one recipient only (the claim plans one person), or NULL for everyone (the due list).
-- The filter applies before the per-row access, block and read checks, which dominate the cost.
DROP FUNCTION IF EXISTS public._message_alert_candidates(text, timestamptz);
CREATE OR REPLACE FUNCTION public._message_alert_candidates(
  p_channel text, p_now timestamptz, p_profile uuid DEFAULT NULL)
RETURNS TABLE (
  profile_id      uuid,
  message_id      uuid,
  conversation_id uuid,
  created_at      timestamptz,
  trigger         text,
  personal        boolean,
  fast_event      uuid
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s public.message_alert_settings;
BEGIN
  IF p_channel IS DISTINCT FROM 'email' THEN
    RAISE EXCEPTION 'message alerts: unknown channel %', p_channel USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  WITH msgs AS (
    SELECT m.id, m.conversation_id AS cid, m.author_id, m.created_at AS mat, m.reply_to_id, m.thread_root_id,
           c.kind AS ckind, c.event_id AS cev, c.dm_user_a, c.dm_user_b
      FROM public.chat_messages m
      JOIN public.chat_conversations c ON c.id = m.conversation_id
     WHERE m.created_at >  p_now - make_interval(days => s.lookback_days)
       AND m.created_at >= COALESCE(s.alerts_since, 'infinity'::timestamptz)
       AND m.created_at <= p_now
       AND m.deleted_at IS NULL
       AND m.author_id IS NOT NULL
       AND m.system_kind IS NULL          -- calls, round roots, listening rounds: never alerts
       AND NOT m.is_transcription         -- transcribed speech posted during an event
       AND c.kind IN ('dm', 'group', 'event')
  ),
  pairs AS (
    -- a direct message: the other participant
    SELECT x.id, x.cid, x.mat, x.author_id,
           CASE WHEN x.author_id = x.dm_user_a THEN x.dm_user_b ELSE x.dm_user_a END AS rcpt,
           'direct'::text AS trig, 1 AS prio
      FROM msgs x WHERE x.ckind = 'dm'
    UNION ALL
    -- a reply to your message
    SELECT x.id, x.cid, x.mat, x.author_id, p.author_id, 'reply', 2
      FROM msgs x JOIN public.chat_messages p ON p.id = x.reply_to_id
     WHERE x.ckind <> 'dm' AND p.author_id IS NOT NULL
    UNION ALL
    -- a message in a thread whose root is yours
    SELECT x.id, x.cid, x.mat, x.author_id, r.author_id, 'reply', 2
      FROM msgs x JOIN public.chat_messages r ON r.id = x.thread_root_id
     WHERE x.ckind <> 'dm' AND r.author_id IS NOT NULL
    UNION ALL
    -- chatter: new messages in an event chat, inside the chatter window
    -- (chatter_days_before the start until the grace window ends)
    SELECT x.id, x.cid, x.mat, x.author_id, mem.uid, 'chatter', 3
      FROM msgs x
      JOIN public.events e ON e.id = x.cev
      CROSS JOIN LATERAL (
        SELECT e.host_id AS uid
        UNION
        SELECT r.profile_id FROM public.event_rsvps r WHERE r.event_id = e.id
      ) mem
     WHERE x.ckind = 'event'
       AND e.status IS DISTINCT FROM 'cancelled'
       AND x.mat >= e.datetime - make_interval(days => s.chatter_days_before)
       AND x.mat <= e.datetime + public.event_grace_interval()
  ),
  best AS (
    SELECT DISTINCT ON (pr.id, pr.rcpt) pr.*
      FROM pairs pr
     WHERE pr.rcpt IS NOT NULL AND pr.rcpt <> pr.author_id
       AND (p_profile IS NULL OR pr.rcpt = p_profile)
     ORDER BY pr.id, pr.rcpt, pr.prio
  )
  SELECT b.rcpt, b.id, b.cid, b.mat, b.trig, (b.trig <> 'chatter'),
         CASE WHEN b.trig = 'chatter' THEN NULL ELSE (
           SELECT e.id
             FROM public.events e
            WHERE e.status IS DISTINCT FROM 'cancelled'
              AND p_now >= e.datetime - make_interval(hours => s.fast_hours_before)
              AND p_now <= e.datetime + public.event_grace_interval()
              AND public._message_alert_event_participant(e.id, b.rcpt)
              AND (e.id = (SELECT c2.event_id FROM public.chat_conversations c2 WHERE c2.id = b.cid)
                   OR ((SELECT c3.kind FROM public.chat_conversations c3 WHERE c3.id = b.cid) = 'dm'
                       AND public._message_alert_event_participant(e.id, b.author_id)))
            ORDER BY e.datetime, e.id
            LIMIT 1) END
    FROM best b
    JOIN public.profiles pf ON pf.id = b.rcpt AND pf.email IS NOT NULL
    LEFT JOIN public.chat_member_state st ON st.conversation_id = b.cid AND st.profile_id = b.rcpt
   WHERE -- can read it at all, and it was written after they joined
         public._chat_access_since(b.cid, b.rcpt) IS NOT NULL
     AND b.mat >= public._chat_access_since(b.cid, b.rcpt)
     AND public._message_alert_joined_at(b.cid, b.rcpt) IS NOT NULL
     AND b.mat >= public._message_alert_joined_at(b.cid, b.rcpt)
     -- a blocked pair, either direction
     AND NOT public._chat_blocked_either(b.rcpt, b.author_id)
     -- unread, not archived
     AND b.mat > COALESCE(st.last_read_at, '-infinity'::timestamptz)
     AND NOT COALESCE(st.archived, false)
     -- not muted (every channel)
     AND NOT EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
                      WHERE mu.profile_id = b.rcpt AND mu.conversation_id = b.cid)
     -- the channel is on for them: no P1815 stop for 'messages'
     AND NOT EXISTS (SELECT 1 FROM public.email_kind_stops ks
                      WHERE ks.profile_id = b.rcpt AND ks.preference = 'messages')
     -- never listed before on this channel
     AND NOT EXISTS (SELECT 1 FROM public.message_alert_items it
                      WHERE it.profile_id = b.rcpt AND it.message_id = b.id);
END;
$$;
REVOKE ALL ON FUNCTION public._message_alert_candidates(text, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

-- The normal cadence for one person, read by the plan AND by the due list so both use one ladder:
-- k = normal emails ignored in a row (0 once a visit follows the last one), and next_at = when the
-- next normal email may go (-infinity before the first; NULL while paused).
CREATE OR REPLACE FUNCTION public._message_alert_ladder(
  p_last_visit timestamptz, p_last_normal timestamptz, p_streak integer, p_paused timestamptz,
  p_ladder integer[])
RETURNS TABLE (k integer, next_at timestamptz)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT v.k,
         CASE WHEN p_paused IS NOT NULL THEN NULL
              WHEN p_last_normal IS NULL THEN '-infinity'::timestamptz
              ELSE p_last_normal
                   + make_interval(days => p_ladder[LEAST(v.k, array_length(p_ladder, 1) - 1) + 1])
         END
    FROM (SELECT CASE WHEN p_last_normal IS NULL
                        OR (p_last_visit IS NOT NULL AND p_last_visit > p_last_normal) THEN 0
                      ELSE COALESCE(p_streak, 0) + 1 END AS k) v;
$$;
REVOKE ALL ON FUNCTION public._message_alert_ladder(timestamptz, timestamptz, integer, timestamptz, integer[])
  FROM PUBLIC, anon, authenticated;

-- The plan for ONE person at p_now: which email (if any) is due and what it lists.
-- Cadence:
--   * nothing is due until the OLDEST unlisted item is grace_minutes old (a newer message never
--     pushes an older one back); once due, the email lists everything unread and unlisted.
--   * normal: not paused, and the cool-down since the last normal email has passed. The cool-down
--     is ladder_days[k+1] where k = emails ignored in a row (no visit since the last one), capped at
--     the last step. Once k reaches the ladder's length, this email is the last one: it says alerts
--     are paused, and none follow until a visit.
--   * fast: inside the fast window (fast_hours_before the start until the grace window ends), with
--     its own grace delay (fast_grace_minutes), personal items only, its own budget (fast_max_per_window per
--     event AND per rolling 24h, fast_cooldown_minutes apart). It ignores the ladder and the pause
--     and never moves either.
--   A normal email wins when both are possible (it lists everything).
-- VOLATILE because it fills a transaction-scoped temp table (_p1810_cand) that the claim reuses.
-- COUPLING: message_alert_claim reads _p1810_cand right after calling this, in the same
-- transaction (the temp schema is always searched, even with search_path = ''). Never call this
-- in one transaction and read the table in another.
CREATE OR REPLACE FUNCTION public._message_alert_plan_for(p_profile uuid, p_now timestamptz)
RETURNS TABLE (
  cadence          text,
  event_id         uuid,
  message_ids      uuid[],
  is_paused_notice boolean,
  new_streak       integer,
  personal         boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s       public.message_alert_settings;
  st      public.message_alert_state;
  v_grace interval;
  v_fgrace interval;
  v_k     integer;
  v_len   integer;
  v_next  timestamptz;
  v_event uuid;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  v_grace := make_interval(mins => s.grace_minutes);
  v_fgrace := make_interval(mins => s.fast_grace_minutes);
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = p_profile;

  CREATE TEMP TABLE IF NOT EXISTS _p1810_cand (
    message_id uuid, conversation_id uuid, created_at timestamptz, trigger text, personal boolean, fast_event uuid
  ) ON COMMIT DROP;
  TRUNCATE _p1810_cand;
  INSERT INTO _p1810_cand
  SELECT c.message_id, c.conversation_id, c.created_at, c.trigger, c.personal, c.fast_event
    FROM public._message_alert_candidates('email', p_now, p_profile) c;

  -- normal
  IF EXISTS (SELECT 1 FROM _p1810_cand WHERE created_at <= p_now - v_grace) THEN
    v_len := array_length(s.ladder_days, 1);
    SELECT l.k, l.next_at INTO v_k, v_next
      FROM public._message_alert_ladder(st.last_visit_at, st.last_normal_sent_at, st.ignored_streak,
                                        st.paused_at, s.ladder_days) l;
    IF v_next IS NOT NULL AND p_now >= v_next THEN
      RETURN QUERY
        SELECT 'normal'::text, NULL::uuid,
               array_agg(c.message_id ORDER BY c.created_at, c.message_id),
               (v_k >= v_len), v_k, bool_or(c.personal)
          FROM _p1810_cand c;
      RETURN;
    END IF;
  END IF;

  -- fast
  SELECT c.fast_event INTO v_event
    FROM _p1810_cand c
   WHERE c.personal AND c.fast_event IS NOT NULL
   GROUP BY c.fast_event
  HAVING min(c.created_at) <= p_now - v_fgrace
   ORDER BY min(c.created_at)
   LIMIT 1;
  IF v_event IS NOT NULL
     AND (SELECT count(*) FROM public.message_alert_emails em
           WHERE em.profile_id = p_profile AND em.cadence = 'fast' AND em.event_id = v_event
             AND em.status <> 'cancelled') < s.fast_max_per_window
     AND (SELECT count(*) FROM public.message_alert_emails em
           WHERE em.profile_id = p_profile AND em.cadence = 'fast'
             AND em.created_at > p_now - interval '24 hours'
             AND em.status <> 'cancelled') < s.fast_max_per_window
     AND NOT EXISTS (SELECT 1 FROM public.message_alert_emails em
                      WHERE em.profile_id = p_profile AND em.cadence = 'fast'
                        AND em.status <> 'cancelled'
                        AND em.created_at > p_now - make_interval(mins => s.fast_cooldown_minutes)) THEN
    RETURN QUERY
      SELECT 'fast'::text, v_event,
             array_agg(c.message_id ORDER BY c.created_at, c.message_id),
             false, COALESCE(st.ignored_streak, 0), true
        FROM _p1810_cand c
       WHERE c.personal AND c.fast_event = v_event;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._message_alert_plan_for(uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. The sender's interface (service role only)
-- ============================================================================

-- Who is due now, personal first (at the ceiling, direct messages and replies go before chatter),
-- then by the oldest waiting item. Returns nothing while the kill switch is off.
-- Leaves out anyone whose normal email cannot go yet (paused, or inside the ladder's cool-down)
-- unless a fast-eligible item is waiting, so a pass never re-plans people who cannot be sent to.
-- p_only_emails: outside production, only these addresses (lower case); NULL = everyone.
DROP FUNCTION IF EXISTS public.message_alerts_due(timestamptz);
CREATE OR REPLACE FUNCTION public.message_alerts_due(
  p_now timestamptz DEFAULT now(), p_only_emails text[] DEFAULT NULL)
RETURNS TABLE (profile_id uuid, personal boolean, oldest timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s public.message_alert_settings;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  IF NOT FOUND OR NOT s.enabled THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT c.profile_id, bool_or(c.personal), min(c.created_at)
    FROM public._message_alert_candidates('email', p_now) c
    JOIN public.profiles pf ON pf.id = c.profile_id
    LEFT JOIN public.message_alert_state st ON st.profile_id = c.profile_id
    LEFT JOIN LATERAL public._message_alert_ladder(st.last_visit_at, st.last_normal_sent_at,
                                                   st.ignored_streak, st.paused_at, s.ladder_days) l ON true
   WHERE p_only_emails IS NULL OR lower(pf.email) = ANY (p_only_emails)
   GROUP BY c.profile_id, l.next_at
  HAVING (min(c.created_at) <= p_now - make_interval(mins => s.grace_minutes)
          AND l.next_at IS NOT NULL AND p_now >= l.next_at)
      OR min(c.created_at) FILTER (WHERE c.personal AND c.fast_event IS NOT NULL)
           <= p_now - make_interval(mins => s.fast_grace_minutes)
   ORDER BY bool_or(c.personal) DESC, min(c.created_at), c.profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alerts_due(timestamptz, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alerts_due(timestamptz, text[]) TO service_role;

-- Claim the due email for one person: recompute the plan under the person's lock, check the
-- ceiling under the settings lock, then write the email row and one item per message.
-- Returns no row when nothing is due, the switch is off or the ceiling is reached (the items stay
-- unclaimed and wait for the next allowed send). RAISES when a cap cannot be checked: fail closed.
CREATE OR REPLACE FUNCTION public.message_alert_claim(p_profile uuid, p_now timestamptz DEFAULT now())
RETURNS TABLE (email_id uuid, cadence text, item_count integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  s       public.message_alert_settings;
  st      public.message_alert_state;
  p       record;
  v_used  integer;
  v_email uuid;
  v_n     integer;
BEGIN
  -- the settings lock serializes claims, which makes the ceiling exact
  SELECT * INTO s FROM public.message_alert_settings WHERE id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'message alerts: settings row missing' USING ERRCODE = 'P0002';
  END IF;
  IF NOT s.enabled THEN
    RETURN;
  END IF;
  IF s.daily_ceiling IS NULL THEN
    RAISE EXCEPTION 'message alerts: daily ceiling not set (failing closed)' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.message_alert_state (profile_id) VALUES (p_profile)
    ON CONFLICT (profile_id) DO NOTHING;
  SELECT * INTO st FROM public.message_alert_state WHERE profile_id = p_profile FOR UPDATE;

  SELECT * INTO p FROM public._message_alert_plan_for(p_profile, p_now) LIMIT 1;
  IF p.cadence IS NULL OR p.message_ids IS NULL OR cardinality(p.message_ids) = 0 THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_used FROM public.message_alert_emails em
   WHERE em.created_at > p_now - interval '24 hours' AND em.status <> 'cancelled';
  IF v_used IS NULL THEN
    RAISE EXCEPTION 'message alerts: ceiling count failed (failing closed)' USING ERRCODE = 'P0001';
  END IF;
  IF v_used >= s.daily_ceiling THEN
    RAISE LOG 'message alerts: daily ceiling % reached; % deferred', s.daily_ceiling, p_profile;
    RETURN;
  END IF;

  INSERT INTO public.message_alert_emails (profile_id, cadence, event_id, is_first, is_paused_notice, created_at,
                                           prev_last_normal_sent_at, prev_ignored_streak)
  VALUES (p_profile, p.cadence, p.event_id, st.first_alert_at IS NULL, p.is_paused_notice, p_now,
          st.last_normal_sent_at, COALESCE(st.ignored_streak, 0))
  RETURNING id INTO v_email;

  -- _p1810_cand was filled by _message_alert_plan_for above, in this transaction
  INSERT INTO public.message_alert_items (profile_id, message_id, email_id, conversation_id, trigger)
  SELECT p_profile, c.message_id, v_email, c.conversation_id, c.trigger
    FROM _p1810_cand c
   WHERE c.message_id = ANY (p.message_ids)
  ON CONFLICT (profile_id, message_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  IF v_n = 0 THEN
    DELETE FROM public.message_alert_emails WHERE id = v_email;
    RETURN;
  END IF;

  UPDATE public.message_alert_state
     SET first_alert_at = COALESCE(first_alert_at, p_now),
         last_normal_sent_at = CASE WHEN p.cadence = 'normal' THEN p_now ELSE last_normal_sent_at END,
         ignored_streak      = CASE WHEN p.cadence = 'normal' THEN p.new_streak ELSE ignored_streak END,
         paused_at           = CASE WHEN p.cadence = 'normal' AND p.is_paused_notice THEN p_now ELSE paused_at END
   WHERE profile_id = p_profile;

  RETURN QUERY SELECT v_email, p.cadence, v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alert_claim(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_claim(uuid, timestamptz) TO service_role;

-- End an email that was never handed to the provider (cancelled) or was refused every time
-- (failed): its items are released, so they can roll into a later email. Safe because neither
-- state was ever delivered. 'unknown' is NEVER released (it may have been delivered).
-- An email nobody received must not pause anyone or use up the first-email explanation, so the
-- claim's paused_at and first_alert_at are undone when they were this email's. A cancelled normal
-- email (never handed to the provider) that is still the person's latest also gives back the ladder
-- step and the cool-down it took, so it cannot push anyone toward the 3/7/14-day gaps (a visit since
-- still counts: LEAST keeps a reset streak at 0). A failed one (refused every time) keeps them, so an
-- address the provider keeps refusing waits a full gap before the next try.
CREATE OR REPLACE FUNCTION public._message_alert_release(p_email uuid, p_status text, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  em public.message_alert_emails;
BEGIN
  IF p_status NOT IN ('cancelled', 'failed') THEN
    RAISE EXCEPTION 'message alerts: release only for cancelled or failed' USING ERRCODE = '22023';
  END IF;
  UPDATE public.message_alert_emails
     SET status = p_status, last_error = left(p_reason, 500), next_attempt_at = NULL
   WHERE id = p_email
  RETURNING * INTO em;
  DELETE FROM public.message_alert_items WHERE email_id = p_email;
  IF em.id IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.message_alert_state st
     SET paused_at = CASE WHEN em.is_paused_notice AND st.paused_at = em.created_at
                          THEN NULL ELSE st.paused_at END,
         first_alert_at = CASE WHEN em.is_first AND st.first_alert_at = em.created_at
                                    AND NOT EXISTS (SELECT 1 FROM public.message_alert_emails o
                                                     WHERE o.profile_id = em.profile_id AND o.id <> em.id
                                                       AND o.status NOT IN ('cancelled', 'failed'))
                               THEN NULL ELSE st.first_alert_at END
   WHERE st.profile_id = em.profile_id;
  IF p_status = 'cancelled' AND em.cadence = 'normal' THEN
    UPDATE public.message_alert_state st
       SET last_normal_sent_at = em.prev_last_normal_sent_at,
           ignored_streak      = LEAST(st.ignored_streak, COALESCE(em.prev_ignored_streak, 0))
     WHERE st.profile_id = em.profile_id
       AND st.last_normal_sent_at = em.created_at;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public._message_alert_release(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Cancel an email before its attempt starts (claimed or waiting to retry), for a reason only the
-- sender knows: the non-production recipient allowlist. An email already in 'sending' ends through
-- message_alert_finish(..., 'not_sent') instead (P1815's helper reported the Stop and sent nothing).
CREATE OR REPLACE FUNCTION public.message_alert_cancel(p_email uuid, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Never 'sending': an attempt in flight ends only through message_alert_finish, so its items
  -- cannot be released and re-listed while the provider may still be delivering it.
  PERFORM 1 FROM public.message_alert_emails WHERE id = p_email AND status IN ('claimed', 'retry') FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM public._message_alert_release(p_email, 'cancelled', p_reason);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alert_cancel(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_cancel(uuid, text) TO service_role;

-- Immediately before handing an email to the provider: re-read the kill switch, the person's
-- choice and their email address, and take the attempt. Returns false (and cancels the email
-- when it can never go) when it must not be sent now.
CREATE OR REPLACE FUNCTION public.message_alert_begin_send(p_email uuid, p_now timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s  public.message_alert_settings;
  em public.message_alert_emails;
BEGIN
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  SELECT * INTO em FROM public.message_alert_emails WHERE id = p_email FOR UPDATE;
  IF NOT FOUND OR em.status NOT IN ('claimed', 'retry') THEN
    RETURN false;
  END IF;
  IF s.id IS NULL OR NOT s.enabled
     OR EXISTS (SELECT 1 FROM public.email_kind_stops ks
                 WHERE ks.profile_id = em.profile_id AND ks.preference = 'messages')
     OR NOT EXISTS (SELECT 1 FROM public.profiles pf WHERE pf.id = em.profile_id AND pf.email IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM public.message_alert_email_items_live(p_email)) THEN
    PERFORM public._message_alert_release(p_email, 'cancelled', 'stopped or nothing left unread at hand-over');
    RETURN false;
  END IF;
  UPDATE public.message_alert_emails
     SET status = 'sending', attempts = attempts + 1, attempt_started_at = p_now
   WHERE id = p_email;
  RETURN true;
END;
$$;

-- The items of an email that may still be shown now: not deleted, still unread, chat not muted or
-- archived, and the reader still has access and no block. Text for the email comes only from here.
CREATE OR REPLACE FUNCTION public.message_alert_email_items_live(p_email uuid)
RETURNS TABLE (
  message_id        uuid,
  conversation_id   uuid,
  conversation_kind text,
  conversation_title text,
  event_title       text,
  dm_other_name     text,
  author_id         uuid,
  author_name       text,
  trigger           text,
  created_at        timestamptz,
  body              text,
  message_kind      text,
  forward_body      text,
  attachment_kind   text,
  is_voice          boolean,
  -- false for a direct message in a 1:1 where the recipient has never written: the email then names
  -- the sender but not the text (a new 1:1 cannot carry someone's words to a stranger)
  recipient_wrote_here boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT m.id, c.id, c.kind, c.title, e.title,
         CASE WHEN c.kind = 'dm' THEN ap.name END,
         m.author_id, ap.name, it.trigger, m.created_at,
         m.body, m.kind, m.forward_snapshot ->> 'body', m.attachment_kind,
         (m.audio_duration_ms IS NOT NULL),
         (c.kind <> 'dm' OR EXISTS (SELECT 1 FROM public.chat_messages mine
                                     WHERE mine.conversation_id = c.id AND mine.author_id = it.profile_id))
    FROM public.message_alert_items it
    JOIN public.message_alert_emails em ON em.id = it.email_id
    JOIN public.chat_messages m ON m.id = it.message_id
    JOIN public.chat_conversations c ON c.id = m.conversation_id
    LEFT JOIN public.events e ON e.id = c.event_id
    LEFT JOIN public.profiles ap ON ap.id = m.author_id
    LEFT JOIN public.chat_member_state st ON st.conversation_id = c.id AND st.profile_id = it.profile_id
   WHERE it.email_id = p_email
     AND m.deleted_at IS NULL
     AND m.author_id IS NOT NULL
     AND m.created_at > COALESCE(st.last_read_at, '-infinity'::timestamptz)
     AND NOT COALESCE(st.archived, false)
     AND NOT EXISTS (SELECT 1 FROM public.chat_alert_mutes mu
                      WHERE mu.profile_id = it.profile_id AND mu.conversation_id = c.id)
     AND public._chat_access_since(c.id, it.profile_id) IS NOT NULL
     AND m.created_at >= public._chat_access_since(c.id, it.profile_id)
     AND public._message_alert_joined_at(c.id, it.profile_id) IS NOT NULL
     AND m.created_at >= public._message_alert_joined_at(c.id, it.profile_id)
     AND NOT public._chat_blocked_either(it.profile_id, m.author_id)
   ORDER BY m.created_at, m.id;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alert_email_items_live(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_email_items_live(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.message_alert_begin_send(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_begin_send(uuid, timestamptz) TO service_role;

-- Everything the email needs besides its items. Only for an email not yet finished.
CREATE OR REPLACE FUNCTION public.message_alert_email_envelope(p_email uuid)
RETURNS TABLE (
  email_id         uuid,
  to_email         text,
  to_name          text,
  cadence          text,
  is_first         boolean,
  is_paused_notice boolean,
  profile_id       uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT em.id, pf.email, pf.name, em.cadence, em.is_first, em.is_paused_notice, em.profile_id
    FROM public.message_alert_emails em
    JOIN public.profiles pf ON pf.id = em.profile_id
   WHERE em.id = p_email AND em.status IN ('claimed', 'retry', 'sending');
$$;
REVOKE ALL ON FUNCTION public.message_alert_email_envelope(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_email_envelope(uuid) TO service_role;

-- Record the outcome of an attempt.
--   'sent'     : the provider accepted it.
--   'rejected' : the provider REFUSED it (a definite not-sent): retried with backoff up to
--                max_attempts, then 'failed'.
--   'unknown'  : we cannot know (timeout, network error after the request left). Never retried.
--   'not_sent' : the provider was never called (P1815's helper reported the Stop, or nothing was
--                left to show): cancelled, and its items are released.
-- Only for an email in 'sending', except that a late 'sent' also settles one that a later pass
-- already marked 'unknown' (it never reported back in time). Returns NULL when nothing was
-- recorded, so the sender can tell a recorded outcome from one that was dropped.
CREATE OR REPLACE FUNCTION public.message_alert_finish(
  p_email uuid, p_outcome text, p_provider_id text DEFAULT NULL, p_error text DEFAULT NULL,
  p_now timestamptz DEFAULT now())
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  s  public.message_alert_settings;
  em public.message_alert_emails;
  v_status text;
BEGIN
  IF p_outcome NOT IN ('sent', 'rejected', 'unknown', 'not_sent') THEN
    RAISE EXCEPTION 'message alerts: unknown outcome %', p_outcome USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.message_alert_settings WHERE id;
  SELECT * INTO em FROM public.message_alert_emails WHERE id = p_email FOR UPDATE;
  IF FOUND AND em.status = 'unknown' AND p_outcome = 'sent' THEN
    UPDATE public.message_alert_emails
       SET status = 'sent', provider_id = COALESCE(p_provider_id, provider_id), sent_at = p_now
     WHERE id = p_email;
    RETURN 'sent';
  END IF;
  IF NOT FOUND OR em.status <> 'sending' THEN
    RETURN NULL;
  END IF;
  IF p_outcome = 'not_sent' THEN
    PERFORM public._message_alert_release(p_email, 'cancelled', COALESCE(p_error, 'not sent'));
    RETURN 'cancelled';
  END IF;
  v_status := CASE
    WHEN p_outcome = 'sent' THEN 'sent'
    WHEN p_outcome = 'unknown' THEN 'unknown'
    WHEN em.attempts >= COALESCE(s.max_attempts, 3) THEN 'failed'
    ELSE 'retry' END;
  IF v_status = 'failed' THEN
    PERFORM public._message_alert_release(p_email, 'failed', COALESCE(p_error, 'refused by the provider'));
    UPDATE public.message_alert_emails SET provider_id = COALESCE(p_provider_id, provider_id) WHERE id = p_email;
    RETURN v_status;
  END IF;
  UPDATE public.message_alert_emails
     SET status = v_status,
         provider_id = COALESCE(p_provider_id, provider_id),
         last_error = CASE WHEN p_outcome = 'sent' THEN last_error ELSE left(p_error, 500) END,
         sent_at = CASE WHEN p_outcome = 'sent' THEN p_now ELSE sent_at END,
         next_attempt_at = CASE WHEN v_status = 'retry'
                                THEN p_now + make_interval(mins => 5 * (2 ^ (em.attempts - 1))::integer)
                                ELSE NULL END
   WHERE id = p_email;
  RETURN v_status;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alert_finish(uuid, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alert_finish(uuid, text, text, text, timestamptz) TO service_role;

-- Start of every pass: record the heartbeat, turn an attempt that never reported back into
-- 'unknown' (never re-sent), and return the emails to (re)try now: refused ones whose backoff has
-- passed, and claims that never reached the provider (a crash between claim and hand-over).
CREATE OR REPLACE FUNCTION public.message_alerts_pass_start(p_now timestamptz DEFAULT now())
RETURNS TABLE (email_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  UPDATE public.message_alert_settings SET last_pass_at = p_now WHERE id;
  UPDATE public.message_alert_emails
     SET status = 'unknown', last_error = 'attempt never reported back'
   WHERE status = 'sending' AND attempt_started_at < p_now - interval '10 minutes';
  RETURN QUERY
  SELECT em.id FROM public.message_alert_emails em
   WHERE (em.status = 'retry' AND em.next_attempt_at <= p_now)
      OR (em.status = 'claimed' AND em.created_at < p_now - interval '10 minutes')
   ORDER BY em.created_at
   LIMIT 200;
END;
$$;
REVOKE ALL ON FUNCTION public.message_alerts_pass_start(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alerts_pass_start(timestamptz) TO service_role;

-- For /day and for a human: is the sender alive and healthy?
CREATE OR REPLACE FUNCTION public.message_alerts_health(p_now timestamptz DEFAULT now())
RETURNS TABLE (
  enabled        boolean,
  last_pass_at   timestamptz,
  stale          boolean,
  sent_24h       integer,
  failed_24h     integer,
  unknown_24h    integer,
  waiting_retry  integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.enabled, s.last_pass_at,
         (s.enabled AND (s.last_pass_at IS NULL OR s.last_pass_at < p_now - interval '30 minutes')),
         (SELECT count(*)::integer FROM public.message_alert_emails WHERE status = 'sent' AND sent_at > p_now - interval '24 hours'),
         (SELECT count(*)::integer FROM public.message_alert_emails WHERE status = 'failed' AND created_at > p_now - interval '24 hours'),
         (SELECT count(*)::integer FROM public.message_alert_emails WHERE status = 'unknown' AND created_at > p_now - interval '24 hours'),
         (SELECT count(*)::integer FROM public.message_alert_emails WHERE status = 'retry')
    FROM public.message_alert_settings s WHERE s.id;
$$;
REVOKE ALL ON FUNCTION public.message_alerts_health(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alerts_health(timestamptz) TO service_role;

-- The switch. Every turn from off to on stamps alerts_since = now(), so nothing written while it
-- was off (before launch, or during an incident) is ever emailed. Turning it on while it is
-- already on keeps the stamp. Service role only (a human runs it on purpose).
CREATE OR REPLACE FUNCTION public.message_alerts_set_enabled(p_enabled boolean)
RETURNS TABLE (enabled boolean, alerts_since timestamptz)
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.message_alert_settings s
     SET enabled = p_enabled,
         alerts_since = CASE WHEN p_enabled AND NOT s.enabled THEN now()
                             WHEN p_enabled THEN COALESCE(s.alerts_since, now())
                             ELSE s.alerts_since END,
         updated_at = now()
   WHERE s.id
  RETURNING s.enabled, s.alerts_since;
$$;
REVOKE ALL ON FUNCTION public.message_alerts_set_enabled(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_alerts_set_enabled(boolean) TO service_role;

-- ============================================================================
-- 4. Signed-in client function
-- ============================================================================

-- "A person responds when they open Clarity": the app calls this once on load when signed in
-- (throttled on the client; also throttled here to one write per 5 minutes). A visit puts the
-- person back on the first ladder step and ends a pause.
CREATE OR REPLACE FUNCTION public.note_clarity_visit()
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.message_alert_state AS ms (profile_id, last_visit_at)
  SELECT v_uid, now() WHERE EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid)
  ON CONFLICT (profile_id) DO UPDATE
     SET last_visit_at = now(), ignored_streak = 0, paused_at = NULL
   WHERE ms.last_visit_at IS NULL
      OR ms.last_visit_at < now() - interval '5 minutes'
      OR ms.paused_at IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.note_clarity_visit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_clarity_visit() TO authenticated;

-- ============================================================================
-- 5. The schedule: every 5 minutes, same vault pattern as dispatch_event_emails_tick (P1256)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.send_message_alerts_tick()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  -- Nothing to do while the kill switch is off: no request at all.
  IF NOT COALESCE((SELECT enabled FROM public.message_alert_settings WHERE id), false) THEN
    RETURN;
  END IF;
  SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'send_message_alerts_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_cron_secret';
  SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'dispatch_event_emails_anon_key';
  IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
    RAISE WARNING 'send_message_alerts_tick: vault config missing (url: %, secret: %, jwt: %) — skipping tick',
      (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
    RETURN;
  END IF;
  PERFORM net.http_post(
    url     := v_url,
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_jwt,
                 'x-cron-secret', v_secret),
    body    := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
END
$function$;
REVOKE ALL ON FUNCTION public.send_message_alerts_tick() FROM PUBLIC, anon, authenticated;

DO $sched$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'send_message_alerts';
    PERFORM cron.schedule('send_message_alerts', '*/5 * * * *', $job$ SELECT public.send_message_alerts_tick(); $job$);
  END IF;
END;
$sched$;

-- ============================================================================
-- 6. Deploy-time check: no client role can reach anything here except note_clarity_visit
-- ============================================================================
DO $grants$
DECLARE
  f record;
  t text;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND (p.proname ~ '^_?message_alert' OR p.proname IN ('send_message_alerts_tick', 'note_clarity_visit'))
  LOOP
    IF has_function_privilege('anon', f.sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1810 grant check: anon can execute %', f.sig;
    END IF;
    IF f.proname <> 'note_clarity_visit' AND has_function_privilege('authenticated', f.sig, 'EXECUTE') THEN
      RAISE EXCEPTION 'P1810 grant check: authenticated can execute %', f.sig;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('authenticated', 'public.note_clarity_visit()', 'EXECUTE') THEN
    RAISE EXCEPTION 'P1810 grant check: authenticated cannot execute note_clarity_visit()';
  END IF;
  FOREACH t IN ARRAY ARRAY['message_alert_settings', 'message_alert_state', 'message_alert_emails', 'message_alert_items'] LOOP
    IF has_table_privilege('anon', 'public.' || t, 'SELECT,INSERT,UPDATE,DELETE')
       OR has_table_privilege('authenticated', 'public.' || t, 'SELECT,INSERT,UPDATE,DELETE') THEN
      RAISE EXCEPTION 'P1810 grant check: a client role has a privilege on %', t;
    END IF;
  END LOOP;
END;
$grants$;
