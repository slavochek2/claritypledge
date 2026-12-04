-- client-safe: deployed clients offer the game only in event calls and never read chat_listening_optins; event rounds keep an event_id, and the event branch of every changed function is unchanged.
-- diffed against: 20261201181407_p1725_listening_game.sql, 20261202072744_p1725_freshness_hardening.sql, 20261201200936_p1725_listening_game_guard_sync.sql, 20261202080849_p1725_r8_polish.sql (and the live bodies on TEST, read 2026-12-04)
-- P1776: the Listening Game in one-on-one (dm) and group calls.
--
-- A round belongs to a chat; its event is optional. Event chats keep every check they had (P1725, P1767).
-- dm and group chats are checked by current membership and the chat's own record of yes
-- (public.chat_listening_optins: one row per chat and person, written only by that person through
-- lg_set_chat_optin). mirror chats stay refused.
--
-- Where a function had an event-specific check (listed from the live bodies on TEST, 2026-12-04):
--   lg_start_round            kind = 'event' gate; _lg_is_opted_in(event_id)       -> per kind (below)
--   lg_accept_round           _lg_is_opted_in(event_id)                            -> _lg_conv_opted_in
--   lg_submit_rating          (no yes check)                                       -> dm/group: pair re-checked
--   lg_update_slider          (no yes check)                                       -> dm/group: pair re-checked
--   lg_cancel_round           host via events.host_id                              -> unchanged: NULL host outside events
--   lg_end_round              host via events.host_id                              -> unchanged: NULL host outside events
--   lg_get_opted_in_users     event only                                           -> unchanged (events); lg_get_chat_optins for chats
--   _trg_lg_end_on_opt_out    event_room_members / event_preparations              -> unchanged; _trg_lg_end_on_chat_opt_out for chats
--   _lg_has_event_access      called by nothing                                    -> unchanged
-- Every read path (rounds, checks policies; ring, cancel, decline, end, topic preview) already resolves
-- access through _chat_access_since / chat_my_access(), which cover dm and group membership.
--
-- Rollback: CREATE OR REPLACE FUNCTION public._lg_chat_game_on() ... SELECT false refuses starting, accepting
-- and saying yes in dm/group chats; ending, declining and cancelling keep working. Event rounds never read the
-- new table.

-- ---------------------------------------------------------------------------------------------------------
-- 1. Rounds: the event is optional; a block can end one.
-- ---------------------------------------------------------------------------------------------------------
ALTER TABLE public.call_listening_rounds ALTER COLUMN event_id DROP NOT NULL;

ALTER TABLE public.call_listening_rounds DROP CONSTRAINT IF EXISTS call_listening_rounds_end_reason_check;
ALTER TABLE public.call_listening_rounds ADD CONSTRAINT call_listening_rounds_end_reason_check
  CHECK (end_reason IS NULL OR end_reason IN ('ended', 'declined', 'cancelled', 'left', 'call_ended', 'opt_out', 'blocked'));

-- ---------------------------------------------------------------------------------------------------------
-- 2. The server switch for dm/group chats.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._lg_chat_game_on()
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT true;
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. A person's yes in a dm or group chat.
-- ---------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_listening_optins (
  conversation_id uuid NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  opted_in        boolean NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS chat_listening_optins_user_idx ON public.chat_listening_optins (user_id);

ALTER TABLE public.chat_listening_optins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_listening_optins FROM anon, authenticated;
GRANT SELECT ON public.chat_listening_optins TO authenticated;

-- Readable by current members only (a removed member loses it with the membership row).
DROP POLICY IF EXISTS chat_listening_optins_select_members ON public.chat_listening_optins;
CREATE POLICY chat_listening_optins_select_members ON public.chat_listening_optins
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.chat_my_access() a(conversation_id, since)
     WHERE a.conversation_id = chat_listening_optins.conversation_id
  ));

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_listening_optins'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_listening_optins;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Helpers.
-- ---------------------------------------------------------------------------------------------------------

-- Whether p_uid's yes counts in this chat: events as before; dm/group only for a current member.
CREATE OR REPLACE FUNCTION public._lg_conv_opted_in(p_conversation_id uuid, p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE((
    SELECT CASE c.kind
      WHEN 'event' THEN public._lg_is_opted_in(c.event_id, p_uid)
      WHEN 'dm' THEN public._chat_access_since(c.id, p_uid) IS NOT NULL AND COALESCE((
        SELECT o.opted_in FROM public.chat_listening_optins o
         WHERE o.conversation_id = c.id AND o.user_id = p_uid), false)
      WHEN 'group' THEN public._chat_access_since(c.id, p_uid) IS NOT NULL AND COALESCE((
        SELECT o.opted_in FROM public.chat_listening_optins o
         WHERE o.conversation_id = c.id AND o.user_id = p_uid), false)
      ELSE false
    END
      FROM public.chat_conversations c
     WHERE c.id = p_conversation_id
  ), false);
$function$;

-- dm/group: both people are members, have said yes, and (dm) have not blocked each other.
-- p_starting also requires the server switch (starting and accepting are refused while it is off).
CREATE OR REPLACE FUNCTION public._lg_assert_chat_pair(p_conversation_id uuid, p_a uuid, p_b uuid, p_starting boolean)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_conv public.chat_conversations;
BEGIN
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind NOT IN ('dm', 'group') THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF p_starting AND NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation_id, p_a) IS NULL
     OR public._chat_access_since(p_conversation_id, p_b) IS NULL THEN
    RAISE EXCEPTION 'listening_game: both people must be members of this chat' USING ERRCODE = '42501';
  END IF;
  IF v_conv.kind = 'dm' AND public._chat_blocked_either(p_a, p_b) THEN
    RAISE EXCEPTION 'listening_game: cannot play with this person' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_conv_opted_in(p_conversation_id, p_a) OR NOT public._lg_conv_opted_in(p_conversation_id, p_b) THEN
    RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
  END IF;
END;
$function$;

-- Ends p_uid's open rounds in one chat (leaving the chat, a no, a block). Same outcome as leaving the call:
-- before the reveal the round is cancelled and its line removed; after it, the round is ended.
CREATE OR REPLACE FUNCTION public._lg_end_user_rounds_in_conv(p_conversation_id uuid, p_uid uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_round      public.call_listening_rounds;
  v_pre_reveal boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));
  FOR v_round IN
    SELECT * FROM public.call_listening_rounds r
     WHERE r.conversation_id = p_conversation_id
       AND r.status IN ('pending', 'active')
       AND p_uid IN (r.starter_id, r.partner_id)
       FOR UPDATE
  LOOP
    DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

    v_pre_reveal := (
      v_round.status = 'pending'
      OR NOT EXISTS (
        SELECT 1 FROM public.call_listening_checks c
         WHERE c.round_id = v_round.id AND c.check_index = 1 AND c.revealed_at IS NOT NULL
      )
    );

    UPDATE public.call_listening_rounds
       SET status = CASE WHEN v_pre_reveal THEN 'cancelled' ELSE 'ended' END,
           ended_by = p_uid,
           end_reason = p_reason,
           ended_at = now()
     WHERE id = v_round.id;

    IF v_pre_reveal AND v_round.thread_root_id IS NOT NULL THEN
      UPDATE public.chat_messages
         SET deleted_at = now(), body = NULL
       WHERE id = v_round.thread_root_id AND deleted_at IS NULL;
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public._lg_conv_opted_in(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lg_assert_chat_pair(uuid, uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lg_end_user_rounds_in_conv(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._lg_chat_game_on() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Saying yes, and who said yes.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lg_set_chat_optin(p_conversation_id uuid, p_opted_in boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_kind text;
  v_row  public.chat_listening_optins;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_opted_in IS NULL THEN
    RAISE EXCEPTION 'listening_game: choose yes or no' USING ERRCODE = '22023';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF v_kind IS NULL OR v_kind NOT IN ('dm', 'group') THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  IF public._chat_access_since(p_conversation_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;
  IF p_opted_in AND NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  INSERT INTO public.chat_listening_optins (conversation_id, user_id, opted_in, updated_at)
  VALUES (p_conversation_id, v_uid, p_opted_in, now())
  ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET opted_in = EXCLUDED.opted_in, updated_at = EXCLUDED.updated_at
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$function$;

-- The members of a dm/group chat and their answers, 50 at a time (p_after = the last user_id of the page before).
-- opted_in is NULL for a member who has not answered.
CREATE OR REPLACE FUNCTION public.lg_get_chat_optins(p_conversation_id uuid, p_after uuid DEFAULT NULL, p_limit integer DEFAULT 50)
 RETURNS TABLE(user_id uuid, opted_in boolean, name text, slug text, avatar_url text, avatar_color text, has_pledged boolean, ears_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_conv public.chat_conversations;
  v_lim  integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 50);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND OR v_conv.kind NOT IN ('dm', 'group') OR public._chat_access_since(p_conversation_id, v_uid) IS NULL THEN
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH members AS (
    SELECT u.id AS uid
      FROM (VALUES (v_conv.dm_user_a), (v_conv.dm_user_b)) AS u(id)
     WHERE v_conv.kind = 'dm' AND u.id IS NOT NULL
    UNION
    SELECT m.user_id FROM public.membership m
     WHERE v_conv.kind = 'group' AND m.org_id = v_conv.org_id
  )
  SELECT mem.uid, o.opted_in, p.name, p.slug, p.avatar_url, p.avatar_color, p.has_pledged, p.ears_count::integer
    FROM members mem
    JOIN public.profiles p ON p.id = mem.uid
    LEFT JOIN public.chat_listening_optins o
      ON o.conversation_id = p_conversation_id AND o.user_id = mem.uid
   WHERE p_after IS NULL OR mem.uid > p_after
   ORDER BY mem.uid
   LIMIT v_lim;
END;
$function$;

REVOKE ALL ON FUNCTION public.lg_set_chat_optin(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lg_set_chat_optin(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.lg_get_chat_optins(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lg_get_chat_optins(uuid, uuid, integer) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 6. What ends a chat round on its own: a no, leaving the group, a block.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_chat_opt_out()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF OLD.opted_in IS TRUE AND NEW.opted_in IS NOT TRUE THEN
    PERFORM public._lg_end_user_rounds_in_conv(NEW.conversation_id, NEW.user_id, 'opt_out');
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_p1776_end_rounds_on_chat_opt_out ON public.chat_listening_optins;
CREATE TRIGGER trg_p1776_end_rounds_on_chat_opt_out
  AFTER UPDATE OF opted_in ON public.chat_listening_optins
  FOR EACH ROW EXECUTE FUNCTION public._trg_lg_end_on_chat_opt_out();

-- Leaving or being removed from the organisation is leaving its chat: the yes is cleared (a rejoin asks again)
-- and the person's open round ends.
CREATE OR REPLACE FUNCTION public._trg_lg_on_membership_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_conv_id uuid;
BEGIN
  FOR v_conv_id IN
    SELECT c.id FROM public.chat_conversations c
     WHERE c.kind = 'group' AND c.org_id = OLD.org_id
  LOOP
    PERFORM public._lg_end_user_rounds_in_conv(v_conv_id, OLD.user_id, 'left');
    UPDATE public.chat_listening_optins
       SET opted_in = false, updated_at = now()
     WHERE conversation_id = v_conv_id AND user_id = OLD.user_id AND opted_in;
  END LOOP;
  RETURN OLD;
END;
$function$;

DROP TRIGGER IF EXISTS trg_p1776_lg_on_membership_delete ON public.membership;
CREATE TRIGGER trg_p1776_lg_on_membership_delete
  AFTER DELETE ON public.membership
  FOR EACH ROW EXECUTE FUNCTION public._trg_lg_on_membership_delete();

-- A block in a one-on-one chat ends the open round there.
CREATE OR REPLACE FUNCTION public._trg_lg_end_on_block()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_conv_id uuid;
BEGIN
  FOR v_conv_id IN
    SELECT c.id FROM public.chat_conversations c
     WHERE c.kind = 'dm'
       AND ((c.dm_user_a = NEW.blocker_id AND c.dm_user_b = NEW.blocked_id)
         OR (c.dm_user_a = NEW.blocked_id AND c.dm_user_b = NEW.blocker_id))
  LOOP
    PERFORM public._lg_end_user_rounds_in_conv(v_conv_id, NEW.blocker_id, 'blocked');
  END LOOP;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_p1776_lg_end_on_block ON public.chat_blocks;
CREATE TRIGGER trg_p1776_lg_end_on_block
  AFTER INSERT ON public.chat_blocks
  FOR EACH ROW EXECUTE FUNCTION public._trg_lg_end_on_block();

REVOKE ALL ON FUNCTION public._trg_lg_end_on_chat_opt_out() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._trg_lg_on_membership_delete() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._trg_lg_end_on_block() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 7. lg_start_round: per chat kind. Event branch byte-for-byte as before (messages included).
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lg_start_round(p_conversation_id uuid, p_partner_id uuid, p_speaker_rating smallint, p_point_id uuid DEFAULT NULL::uuid, p_story_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid           uuid := auth.uid();
  v_conv          public.chat_conversations;
  v_call          public.chat_calls;
  v_access_since  timestamptz;
  v_partner_since timestamptz;
  v_topic_since   timestamptz;
  v_is_event      boolean;
  v_where         text;
  v_round_id      uuid := gen_random_uuid();
  v_root_id       uuid;
  v_round         public.call_listening_rounds;
  v_check         public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_partner_id IS NULL OR p_partner_id = v_uid THEN
    RAISE EXCEPTION 'listening_game: invalid partner' USING ERRCODE = '22023';
  END IF;
  IF p_speaker_rating IS NULL OR p_speaker_rating < 0 OR p_speaker_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;
  IF p_point_id IS NOT NULL AND p_story_id IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: choose at most one point or story' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
  END IF;
  v_is_event := (v_conv.kind = 'event');
  IF v_is_event THEN
    IF v_conv.event_id IS NULL THEN
      RAISE EXCEPTION 'listening_game: only available in event calls' USING ERRCODE = '42501';
    END IF;
  ELSIF v_conv.kind NOT IN ('dm', 'group') OR NOT public._lg_chat_game_on() THEN
    RAISE EXCEPTION 'listening_game: not available in this chat' USING ERRCODE = '42501';
  END IF;
  v_where := CASE WHEN v_is_event THEN 'this event chat' ELSE 'this chat' END;

  v_access_since := public._chat_access_since(p_conversation_id, v_uid);
  IF v_access_since IS NULL THEN
    IF v_is_event THEN
      RAISE EXCEPTION 'listening_game: not an event member' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'listening_game: not a member of this chat' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || p_conversation_id::text));

  BEGIN
    SELECT * INTO v_call
      FROM public.chat_calls c
     WHERE c.conversation_id = p_conversation_id
       AND c.ended_at IS NULL
     ORDER BY c.started_at DESC
     LIMIT 1
     FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: no active call' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_call.id, v_uid) OR NOT public._lg_is_in_call(v_call.id, p_partner_id) THEN
    RAISE EXCEPTION 'listening_game: both participants must be in the call' USING ERRCODE = '42501';
  END IF;

  IF v_is_event THEN
    IF NOT public._lg_is_opted_in(v_conv.event_id, v_uid) OR NOT public._lg_is_opted_in(v_conv.event_id, p_partner_id) THEN
      RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
    END IF;
    v_topic_since := v_access_since;
  ELSE
    PERFORM public._lg_assert_chat_pair(p_conversation_id, v_uid, p_partner_id, true);
    v_partner_since := public._chat_access_since(p_conversation_id, p_partner_id);
    -- A topic must be one both players may see: shared after both of them joined.
    v_topic_since := GREATEST(v_access_since, v_partner_since);
  END IF;

  IF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.point_positions pp
       WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
    ) THEN
      RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.chat_messages m
       WHERE m.conversation_id = p_conversation_id
         AND m.attachment_kind = 'point'
         AND m.attachment_id = p_point_id
         AND m.deleted_at IS NULL
         AND m.created_at >= v_topic_since
    ) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_story_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.stories st
       WHERE st.id = p_story_id
         AND (
           (st.author_id = v_uid AND st.visibility = 'public')
           OR EXISTS (
             SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = p_conversation_id
                AND m.attachment_kind = 'story'
                AND m.attachment_id = p_story_id
                AND m.deleted_at IS NULL
                AND m.created_at >= v_topic_since
           )
         )
    ) THEN
      RAISE EXCEPTION 'listening_game: story is not available in %', v_where USING ERRCODE = '42501';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.call_listening_rounds r
     WHERE r.call_id = v_call.id
       AND r.status IN ('pending', 'active')
  ) THEN
    RAISE EXCEPTION 'listening_game: a listening round is already open' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.chat_messages (
    conversation_id, author_id, body, kind, system_kind, created_at
  ) VALUES (
    p_conversation_id,
    v_uid,
    jsonb_build_object(
      'v', 1,
      'round_id', v_round_id,
      'starter_id', v_uid,
      'partner_id', p_partner_id,
      'speaker_id', v_uid,
      'listener_id', p_partner_id,
      'point_id', p_point_id,
      'story_id', p_story_id
    )::text,
    'message',
    'listening_round',
    now()
  )
  RETURNING id INTO v_root_id;

  INSERT INTO public.call_listening_rounds (
    id, call_id, conversation_id, event_id, thread_root_id, point_id, story_id,
    starter_id, partner_id, speaker_id, listener_id,
    speaker_card, listener_card, status, current_check_index, created_at
  ) VALUES (
    v_round_id, v_call.id, p_conversation_id, CASE WHEN v_is_event THEN v_conv.event_id END, v_root_id, p_point_id, p_story_id,
    v_uid, p_partner_id, v_uid, p_partner_id,
    'speaker', 'listener', 'pending', 1, now()
  )
  RETURNING * INTO v_round;

  INSERT INTO public.call_listening_checks (
    round_id, conversation_id, check_index, asked_by,
    speaker_id, listener_id, speaker_answered, listener_answered, created_at
  ) VALUES (
    v_round_id, p_conversation_id, 1, v_uid,
    v_uid, p_partner_id, true, false, now()
  )
  RETURNING * INTO v_check;

  INSERT INTO public.call_listening_sealed_ratings (check_id, round_id, user_id, role, rating)
  VALUES (v_check.id, v_round_id, v_uid, 'speaker', p_speaker_rating);

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- 8. lg_accept_round: the yes resolved by chat kind; dm/group re-check the pair.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lg_accept_round(p_round_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_kind         text;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_conv_id;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  BEGIN
    SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.partner_id <> v_uid THEN
    RAISE EXCEPTION 'listening_game: only the invited partner can accept' USING ERRCODE = '42501';
  END IF;
  IF v_round.status <> 'pending' THEN
    RAISE EXCEPTION 'listening_game: round is not pending' USING ERRCODE = '22023';
  END IF;

  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to accept' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_round.starter_id) THEN
    RAISE EXCEPTION 'listening_game: starter has left the call' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'event' THEN
    IF NOT public._lg_is_opted_in(v_round.event_id, v_uid) OR NOT public._lg_is_opted_in(v_round.event_id, v_round.starter_id) THEN
      RAISE EXCEPTION 'listening_game: both participants must be opted in' USING ERRCODE = '42501';
    END IF;
  ELSE
    PERFORM public._lg_assert_chat_pair(v_conv_id, v_uid, v_round.starter_id, true);
  END IF;

  UPDATE public.call_listening_rounds
     SET status = 'active',
         accepted_at = now()
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- 9. lg_submit_rating: dm/group re-check the pair (members, yes, not blocked). Events unchanged.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lg_submit_rating(p_round_id uuid, p_check_index integer, p_rating integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_kind         text;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
  v_sp_rating    smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NULL OR p_rating < 0 OR p_rating > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_conv_id;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;
  BEGIN
    SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to submit a rating' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_check
    FROM public.call_listening_checks c
   WHERE c.round_id = p_round_id AND c.check_index = p_check_index
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: check not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_check.revealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: check already revealed' USING ERRCODE = '22023';
  END IF;

  IF v_uid <> v_check.speaker_id AND v_uid <> v_check.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can submit ratings' USING ERRCODE = '42501';
  END IF;
  IF v_uid = v_check.speaker_id THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;
  IF v_check.listener_answered THEN
    RAISE EXCEPTION 'listening_game: already answered' USING ERRCODE = '23505';
  END IF;
  IF v_kind <> 'event' THEN
    PERFORM public._lg_assert_chat_pair(v_conv_id, v_round.speaker_id, v_round.listener_id, false);
  END IF;

  SELECT sr.rating INTO v_sp_rating
    FROM public.call_listening_sealed_ratings sr
   WHERE sr.check_id = v_check.id
     AND sr.user_id = v_check.speaker_id;

  IF v_sp_rating IS NULL THEN
    RAISE EXCEPTION 'listening_game: speaker rating missing' USING ERRCODE = '55000';
  END IF;

  UPDATE public.call_listening_checks
     SET listener_answered = true,
         speaker_rating = v_sp_rating,
         listener_rating = p_rating::smallint,
         verified_understanding = LEAST(v_sp_rating, p_rating::smallint),
         rating_gap = ABS(v_sp_rating - p_rating::smallint),
         revealed_at = now()
   WHERE id = v_check.id
  RETURNING * INTO v_check;

  DELETE FROM public.call_listening_sealed_ratings WHERE round_id = v_round.id;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_sp_rating,
         listener_slider = p_rating::smallint,
         verified_10_at = CASE
           WHEN v_sp_rating = 10 AND p_rating = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN jsonb_build_object('round', to_jsonb(v_round), 'check', to_jsonb(v_check));
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------
-- 10. lg_update_slider: the live 0-10 after the reveal is rating too; dm/group re-check the pair.
-- ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lg_update_slider(p_round_id uuid, p_value smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid          uuid := auth.uid();
  v_conv_id      uuid;
  v_call_id      uuid;
  v_created_at   timestamptz;
  v_access_since timestamptz;
  v_kind         text;
  v_call         public.chat_calls;
  v_round        public.call_listening_rounds;
  v_check        public.call_listening_checks;
  v_new_sp       smallint;
  v_new_li       smallint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'listening_game: authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 10 THEN
    RAISE EXCEPTION 'listening_game: rating must be between 0 and 10' USING ERRCODE = '22023';
  END IF;

  SELECT r.conversation_id, r.call_id, r.created_at INTO v_conv_id, v_call_id, v_created_at
    FROM public.call_listening_rounds r
   WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  v_access_since := public._chat_access_since(v_conv_id, v_uid);
  IF v_access_since IS NULL OR v_created_at < v_access_since THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_conv_id;

  PERFORM pg_advisory_xact_lock(hashtext('p1725_lg_conv:' || v_conv_id::text));

  IF v_call_id IS NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;
  BEGIN
    SELECT * INTO v_call FROM public.chat_calls c WHERE c.id = v_call_id FOR SHARE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'listening_game: call ending' USING ERRCODE = '55P03';
  END;
  IF NOT FOUND OR v_call.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'listening_game: call has ended' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'listening_game: round not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'listening_game: round is not active' USING ERRCODE = '22023';
  END IF;
  IF v_uid <> v_round.speaker_id AND v_uid <> v_round.listener_id THEN
    RAISE EXCEPTION 'listening_game: only the pair can update sliders' USING ERRCODE = '42501';
  END IF;
  IF NOT public._lg_is_in_call(v_round.call_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: must be in the call to update slider' USING ERRCODE = '42501';
  END IF;
  IF v_kind <> 'event' THEN
    PERFORM public._lg_assert_chat_pair(v_conv_id, v_round.speaker_id, v_round.listener_id, false);
  END IF;

  SELECT * INTO v_check FROM public.call_listening_checks c
   WHERE c.round_id = v_round.id AND c.check_index = 1;
  IF NOT FOUND OR v_check.revealed_at IS NULL THEN
    RAISE EXCEPTION 'listening_game: check 1 is not yet revealed' USING ERRCODE = '22023';
  END IF;

  v_new_sp := CASE WHEN v_uid = v_round.speaker_id THEN p_value ELSE v_round.speaker_slider END;
  v_new_li := CASE WHEN v_uid = v_round.listener_id THEN p_value ELSE v_round.listener_slider END;

  UPDATE public.call_listening_rounds
     SET speaker_slider = v_new_sp,
         listener_slider = v_new_li,
         verified_10_at = CASE
           WHEN v_new_sp = 10 AND v_new_li = 10 THEN COALESCE(v_round.verified_10_at, now())
           ELSE NULL
         END
   WHERE id = v_round.id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$function$;
