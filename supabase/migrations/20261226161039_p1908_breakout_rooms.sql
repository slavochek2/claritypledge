-- Migration: P1908 — breakout rooms in calls (1/2): tables, the call's host, room history
-- Spec: features/p1908_breakout_rooms_in_calls.md
-- diffed against: _chat_call_host_of  20261223162415_p1865_host_call_controls.sql (one added arm, 'group')
--                 chat_messages_system_kind_check  20261211100048_p1800_new_groups.sql (one added kind, 'breakout_room')
--
-- WHAT CHANGES
--   1. One breakout session per opening of rooms, its rooms (each with a thread root), each person's assignment and current
--      room, and every stay with its start and end. One parent call stays one row (chat_calls_one_running is untouched).
--   2. An organisation chat's call has a host: whoever started it, until they lose the chat (host_revoked_at, never undone
--      for that call).
-- client-safe: new tables are unreachable by browsers; an older client ignores the new system_kind.

-- ── 1. Tables ───────────────────────────────────────────────────────────────
CREATE TABLE public.chat_breakout_sessions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id        uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  opened_by      uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  opened_at      timestamptz NOT NULL DEFAULT now(),
  -- the three deadlines of decision 6, kept apart; the rooms close at the earliest that is set
  timer_ends_at  timestamptz,
  close_at       timestamptz,
  host_gone_at   timestamptz,
  host_missed_at timestamptz,   -- the first sweep run that found the host in no room of the call
  closed_at      timestamptz,
  -- bumped by every change, so a browser can drop an answer older than the one it has
  rev            integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX chat_breakout_one_open ON public.chat_breakout_sessions (call_id) WHERE closed_at IS NULL;
CREATE INDEX chat_breakout_sessions_call ON public.chat_breakout_sessions (call_id, opened_at);

CREATE TABLE public.chat_breakout_rooms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES public.chat_breakout_sessions(id) ON DELETE CASCADE,
  position        integer NOT NULL CHECK (position >= 1),
  name            text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  root_message_id uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
  help_by         uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  help_at         timestamptz,
  deleted_at      timestamptz
);
CREATE INDEX chat_breakout_rooms_session ON public.chat_breakout_rooms (session_id, position);

-- room NULL = the main call, for both the host's plan and where the person is
CREATE TABLE public.chat_breakout_people (
  session_id    uuid NOT NULL REFERENCES public.chat_breakout_sessions(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  assigned_room uuid REFERENCES public.chat_breakout_rooms(id) ON DELETE SET NULL,
  current_room  uuid REFERENCES public.chat_breakout_rooms(id) ON DELETE SET NULL,
  prompt        boolean NOT NULL DEFAULT false,
  present       boolean NOT NULL DEFAULT true,
  moved_at      timestamptz,   -- their last pass while rooms were open; NULL once they left the call
  muted_at      timestamptz,   -- the host muted them; a pass issued just after carries it
  PRIMARY KEY (session_id, user_id)
);

CREATE TABLE public.chat_breakout_stays (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  call_id    uuid NOT NULL REFERENCES public.chat_calls(id) ON DELETE CASCADE,
  room_id    uuid NOT NULL REFERENCES public.chat_breakout_rooms(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at   timestamptz
);
CREATE UNIQUE INDEX chat_breakout_one_stay ON public.chat_breakout_stays (call_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX chat_breakout_stays_lookup ON public.chat_breakout_stays (user_id, started_at);

DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chat_breakout_sessions', 'chat_breakout_rooms', 'chat_breakout_people', 'chat_breakout_stays'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END
$rls$;
COMMENT ON TABLE public.chat_breakout_stays IS
  'P1908 decision 3: who was in which breakout room, from when to when, written by the server when it grants a pass. The transcript cleanup reads it to choose a line''s thread.';

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_system_kind_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_system_kind_check
  CHECK (system_kind IS NULL OR system_kind IN ('round_thread', 'outside_rounds', 'call', 'call_unread', 'listening_round', 'circle_event', 'breakout_room'));

-- ── 2. The host of a call ───────────────────────────────────────────────────
ALTER TABLE public.chat_calls ADD COLUMN host_revoked_at timestamptz;
COMMENT ON COLUMN public.chat_calls.host_revoked_at IS
  'P1908: when the starter of an organisation chat''s call lost that chat. The call has no host from then on, also if they get access back.';

CREATE OR REPLACE FUNCTION public._chat_call_host_of(p_call uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
           WHEN cv.kind = 'circle' THEN public._circle_host(cv.id)
           WHEN cv.kind = 'event' THEN (SELECT e.host_id FROM public.events e
                                         WHERE e.id = cv.event_id AND e.meeting_mode = 'online_cp')
           WHEN cv.kind = 'group' AND c.host_revoked_at IS NULL THEN c.started_by   -- P1908
         END
    FROM public.chat_calls c
    JOIN public.chat_conversations cv ON cv.id = c.conversation_id
   WHERE c.id = p_call AND c.ended_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public._chat_call_host_of(uuid) FROM PUBLIC, anon, authenticated;

-- Losing the organisation (removed, left, or no longer accepted) ends the starter's hosting of its running call for good.
CREATE FUNCTION public._trg_p1908_host_revoked()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.accepted_at IS NOT NULL AND NEW.org_id = OLD.org_id AND NEW.user_id = OLD.user_id THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_calls c JOIN public.chat_conversations cv ON cv.id = c.conversation_id
                  WHERE cv.kind = 'group' AND cv.org_id = OLD.org_id AND c.started_by = OLD.user_id AND c.ended_at IS NULL) THEN
    RETURN NULL;
  END IF;
  -- The pass lock before the call's row, the order every other writer of a call takes them in.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1711:chat_call_pass', 0));
  UPDATE public.chat_calls c
     SET host_revoked_at = now()   -- the rooms it leaves open get their deadline in part 2's trigger on this column
    FROM public.chat_conversations cv
   WHERE cv.id = c.conversation_id AND cv.kind = 'group' AND cv.org_id = OLD.org_id
     AND c.started_by = OLD.user_id AND c.ended_at IS NULL AND c.host_revoked_at IS NULL;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._trg_p1908_host_revoked() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_p1908_host_revoked
  AFTER DELETE OR UPDATE OF accepted_at, org_id, user_id ON public.membership
  FOR EACH ROW EXECUTE FUNCTION public._trg_p1908_host_revoked();

-- ── 3. Where a person was at a moment ───────────────────────────────────────
-- When the rooms close: the earliest deadline set. 'infinity' when none is.
CREATE FUNCTION public._chat_breakout_deadline(s public.chat_breakout_sessions)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(LEAST(s.timer_ends_at, s.close_at, s.host_gone_at), 'infinity'::timestamptz);
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_deadline(public.chat_breakout_sessions) FROM PUBLIC, anon, authenticated;

-- Every stay in a breakout room of that chat's calls as [a, b). Nothing runs at the deadline itself, so a stay not yet
-- written as ended is read as ending there, or with the call.
CREATE FUNCTION public._chat_breakout_spans(p_conversation uuid)
RETURNS TABLE (user_id uuid, room_id uuid, a timestamptz, b timestamptz)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.user_id, s.room_id, s.started_at,
         COALESCE(s.ended_at, LEAST(public._chat_breakout_deadline(x), c.ended_at))
    FROM public.chat_breakout_stays s
    JOIN public.chat_calls c ON c.id = s.call_id AND c.conversation_id = p_conversation
    JOIN public.chat_breakout_rooms r ON r.id = s.room_id
    JOIN public.chat_breakout_sessions x ON x.id = r.session_id;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_spans(uuid) FROM PUBLIC, anon, authenticated;

-- The thread root of the breakout room p_user was in at p_at, in a call of that chat; NULL for the main call.
CREATE FUNCTION public._chat_breakout_root_at(p_conversation uuid, p_user uuid, p_at timestamptz)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  -- The cleanup counts in whole milliseconds, rounded down, so a piece that starts with a stay can read as a hair before it.
  SELECT r.root_message_id
    FROM public._chat_breakout_spans(p_conversation) s
    JOIN public.chat_breakout_rooms r ON r.id = s.room_id
   WHERE s.user_id = p_user AND s.a <= p_at + interval '2 milliseconds' AND s.b > p_at + interval '2 milliseconds'
   ORDER BY s.a DESC
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public._chat_breakout_root_at(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
