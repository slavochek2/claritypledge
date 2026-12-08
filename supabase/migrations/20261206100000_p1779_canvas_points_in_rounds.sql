-- client-safe: lg_start_round keeps every argument name and adds p_canvas_id with a default, so a deployed client's
--   named-argument call (5 or fewer) still resolves to the new function (the p1725/p1776 integration suites call it with
--   3 named arguments and pass); the other REVOKEs are on objects this migration creates.
-- diffed against: 20261204060808_p1776_listening_game_in_chat_calls.sql (lg_start_round, lg_accept_round),
--   20261202080849_p1725_r8_polish.sql (lg_get_round_topic_preview)
-- new function: _lg_canvas_points_on, _lg_canvas_current_version, _lg_canvas_pick_ok, lg_list_canvas_round_points
-- P1779: pick a point from a Clarity Canvas for a listening round.
-- Both players must be able to open the canvas (owner, or an audience entry: _canvas_can_read; a canvas open by link
-- alone never counts, and nothing here reads its token). Only the newest PUBLISHED version's current points.
-- The round's canvas lives in its own table with no client privilege, so watchers can never read the canvas id
-- (call_listening_rounds is granted whole and published to realtime). Rollback: _lg_canvas_points_on() -> false.

CREATE TABLE IF NOT EXISTS public.call_listening_round_canvases (
  round_id  uuid PRIMARY KEY REFERENCES public.call_listening_rounds(id) ON DELETE CASCADE,
  canvas_id uuid NOT NULL REFERENCES public.canvases(id) ON DELETE CASCADE
);
ALTER TABLE public.call_listening_round_canvases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.call_listening_round_canvases FROM PUBLIC, anon, authenticated;

-- The one switch (Rollback Strategy): false stops listing, starting and accepting canvas rounds.
CREATE OR REPLACE FUNCTION public._lg_canvas_points_on()
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public._lg_canvas_points_on() FROM PUBLIC, anon, authenticated;

-- The newest published version of a canvas, or NULL.
CREATE OR REPLACE FUNCTION public._lg_canvas_current_version(p_canvas uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT v.name FROM public.canvas_versions v
   WHERE v.canvas_id = p_canvas AND v.published_at IS NOT NULL
   ORDER BY v.published_seq DESC
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public._lg_canvas_current_version(uuid) FROM PUBLIC, anon, authenticated;

-- True when both people can open the canvas and the point is a current point of its newest published version.
CREATE OR REPLACE FUNCTION public._lg_canvas_pick_ok(p_canvas uuid, p_point uuid, p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public._lg_canvas_points_on()
     AND p_canvas IS NOT NULL AND p_point IS NOT NULL
     AND public._canvas_can_read(p_canvas, p_a)
     AND public._canvas_can_read(p_canvas, p_b)
     AND EXISTS (
       SELECT 1
         FROM public.canvases c
         JOIN public.points p ON p.id = p_point
        WHERE c.id = p_canvas
          AND p.first_validator_id = c.owner_id
          AND p.superseded_by IS NULL
          AND public._lg_canvas_current_version(c.id) IS NOT NULL
          AND p.system_tags @> ARRAY['canvas_' || public._lg_canvas_current_version(c.id)]::text[]
          AND p.system_tags && public._canvas_box_tags()
     )
$$;
REVOKE ALL ON FUNCTION public._lg_canvas_pick_ok(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The listing: canvas points the caller and the chosen listener can both open, newest canvas first, 50 at a time.
-- The client passes ids and the search text only (p_box_tags: the box tags whose shown title matches that text,
-- since box titles live in the client). Access is asked once per canvas and person, never per point.
CREATE OR REPLACE FUNCTION public.lg_list_canvas_round_points(
  p_conversation_id uuid, p_listener_id uuid, p_query text DEFAULT NULL, p_box_tags text[] DEFAULT NULL, p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_conv  public.chat_conversations;
  v_q     text := NULLIF(lower(btrim(COALESCE(p_query, ''))), '');
  v_off   integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb;
  v_more  boolean;
BEGIN
  IF v_uid IS NULL OR p_listener_id IS NULL OR p_listener_id = v_uid OR NOT public._lg_canvas_points_on() THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false);
  END IF;
  SELECT * INTO v_conv FROM public.chat_conversations c WHERE c.id = p_conversation_id;
  IF NOT FOUND
     OR public._chat_access_since(p_conversation_id, v_uid) IS NULL
     OR public._chat_access_since(p_conversation_id, p_listener_id) IS NULL THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false);
  END IF;
  IF v_conv.kind = 'event' THEN
    IF v_conv.event_id IS NULL
       OR NOT public._lg_is_opted_in(v_conv.event_id, v_uid)
       OR NOT public._lg_is_opted_in(v_conv.event_id, p_listener_id) THEN
      RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false);
    END IF;
  ELSIF v_conv.kind NOT IN ('dm', 'group') OR NOT public._lg_chat_game_on()
     OR (v_conv.kind = 'dm' AND public._chat_blocked_either(v_uid, p_listener_id))
     OR NOT public._lg_conv_opted_in(p_conversation_id, v_uid)
     OR NOT public._lg_conv_opted_in(p_conversation_id, p_listener_id) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false);
  END IF;
  IF v_q IS NOT NULL THEN
    v_q := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  WITH cand AS (
    -- Only a canvas owned by one of the two, or with an audience entry, can admit anyone but its owner.
    SELECT c.id, c.owner_id, c.name, c.title
      FROM public.canvases c
     WHERE c.owner_id IN (v_uid, p_listener_id)
        OR EXISTS (SELECT 1 FROM public.canvas_audience a WHERE a.canvas_id = c.id)
  ),
  ok AS MATERIALIZED (
    SELECT cand.*, ver.name AS ver, ver.published_at
      FROM cand
      CROSS JOIN LATERAL (
        SELECT v.name, v.published_at FROM public.canvas_versions v
         WHERE v.canvas_id = cand.id AND v.published_at IS NOT NULL
         ORDER BY v.published_seq DESC LIMIT 1
      ) ver
     WHERE public._canvas_can_read(cand.id, v_uid)
       AND public._canvas_can_read(cand.id, p_listener_id)
  ),
  rows AS (
    SELECT ok.id AS canvas_id, ok.owner_id, ok.name AS canvas_name, ok.title AS canvas_title, ok.published_at,
           pr.name AS owner_name, pr.slug AS owner_slug,
           p.id AS point_id, p.statement, p.created_at,
           (SELECT t FROM unnest(p.system_tags) t WHERE t = ANY (public._canvas_box_tags()) LIMIT 1) AS box_tag,
           EXISTS (SELECT 1 FROM public.point_positions pp WHERE pp.point_id = p.id AND pp.user_id = v_uid) AS has_position
      FROM ok
      JOIN public.points p
        ON p.first_validator_id = ok.owner_id
       AND p.superseded_by IS NULL
       AND p.system_tags @> ARRAY['canvas_' || ok.ver]::text[]
       AND p.system_tags && public._canvas_box_tags()
      LEFT JOIN public.profiles pr ON pr.id = ok.owner_id
  ),
  hits AS (
    SELECT * FROM rows r
     WHERE v_q IS NULL
        OR lower(r.statement) LIKE v_q
        OR lower(COALESCE(r.canvas_title, '')) LIKE v_q
        OR lower(replace(r.canvas_name, '_', ' ')) LIKE v_q
        OR lower(COALESCE(r.owner_name, '')) LIKE v_q
        OR r.box_tag = ANY (COALESCE(p_box_tags, '{}'::text[]))
     ORDER BY r.published_at DESC, r.canvas_id, r.created_at, r.point_id
     OFFSET v_off
     LIMIT 51
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'point_id', h.point_id, 'statement', h.statement, 'box', h.box_tag,
           'canvas_id', h.canvas_id, 'canvas_name', h.canvas_name, 'canvas_title', h.canvas_title,
           'owner_id', h.owner_id, 'owner_name', h.owner_name, 'owner_slug', h.owner_slug,
           'has_position', h.has_position, 'created_at', h.created_at
         ) ORDER BY h.published_at DESC, h.canvas_id, h.created_at, h.point_id) FILTER (WHERE h.rn <= 50), '[]'::jsonb),
         COUNT(*) > 50
    INTO v_items, v_more
    FROM (SELECT hits.*, row_number() OVER (ORDER BY hits.published_at DESC, hits.canvas_id, hits.created_at, hits.point_id) AS rn FROM hits) h;

  RETURN jsonb_build_object('items', v_items, 'has_more', COALESCE(v_more, false));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_list_canvas_round_points(uuid, uuid, text, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_list_canvas_round_points(uuid, uuid, text, text[], integer) TO authenticated;

-- lg_start_round gains the canvas; the 5-argument form goes, so a call can never skip the canvas check by overload.
DROP FUNCTION IF EXISTS public.lg_start_round(uuid, uuid, smallint, uuid, uuid);
CREATE OR REPLACE FUNCTION public.lg_start_round(p_conversation_id uuid, p_partner_id uuid, p_speaker_rating smallint, p_point_id uuid DEFAULT NULL::uuid, p_story_id uuid DEFAULT NULL::uuid, p_canvas_id uuid DEFAULT NULL::uuid)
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
  IF p_canvas_id IS NOT NULL AND p_point_id IS NULL THEN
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

  -- P1779: access before position, so a refusal never tells a stranger that a point exists. A canvas point needs
  -- both players to open the canvas (owner or an audience entry; the link alone never counts); one answer for
  -- "no such point", "no such canvas" and "not for you".
  IF p_point_id IS NOT NULL AND p_canvas_id IS NOT NULL THEN
    IF NOT public._lg_canvas_pick_ok(p_canvas_id, p_point_id, v_uid, p_partner_id) THEN
      RAISE EXCEPTION 'listening_game: point is not shared in %', v_where USING ERRCODE = '42501';
    END IF;
  ELSIF p_point_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.points pt
       WHERE pt.id = p_point_id
         AND pt.superseded_by IS NULL
    ) OR NOT EXISTS (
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
  IF p_point_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.point_positions pp
     WHERE pp.point_id = p_point_id AND pp.user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'listening_game: set your position on this point first' USING ERRCODE = '42501';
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

  IF p_canvas_id IS NOT NULL THEN
    INSERT INTO public.call_listening_round_canvases (round_id, canvas_id) VALUES (v_round_id, p_canvas_id);
  END IF;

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

REVOKE ALL ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_start_round(uuid, uuid, smallint, uuid, uuid, uuid) TO authenticated;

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
  v_canvas_id    uuid;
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

  -- P1779: a canvas point is checked again; access may have ended since the request.
  SELECT rc.canvas_id INTO v_canvas_id FROM public.call_listening_round_canvases rc WHERE rc.round_id = v_round.id;
  IF FOUND AND NOT public._lg_canvas_pick_ok(v_canvas_id, v_round.point_id, v_round.starter_id, v_uid) THEN
    RAISE EXCEPTION 'listening_game: point is no longer available' USING ERRCODE = '42501';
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

-- The round's words, per viewer. A canvas round shows its point only to someone who can open the canvas now
-- (or when the point is public anyway); nothing says it came from a canvas.
CREATE OR REPLACE FUNCTION public.lg_get_round_topic_preview(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid := auth.uid();
  v_round        public.call_listening_rounds;
  v_access_since timestamptz;
  v_text         text;
  v_canvas_id    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_round FROM public.call_listening_rounds r WHERE r.id = p_round_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_access_since := public._chat_access_since(v_round.conversation_id, v_uid);
  IF v_access_since IS NULL OR v_round.created_at < v_access_since THEN
    RETURN NULL;
  END IF;

  IF v_round.point_id IS NOT NULL THEN
    SELECT rc.canvas_id INTO v_canvas_id FROM public.call_listening_round_canvases rc WHERE rc.round_id = v_round.id;
    IF FOUND THEN
      SELECT pt.statement INTO v_text
        FROM public.points pt
       WHERE pt.id = v_round.point_id
         AND (pt.visibility = 'public' OR public._canvas_can_read(v_canvas_id, v_uid));
    ELSE
      SELECT pt.statement INTO v_text
        FROM public.points pt
       WHERE pt.id = v_round.point_id
         AND (
           pt.visibility = 'public'
           OR pt.first_validator_id = v_uid
           OR EXISTS (
             SELECT 1 FROM public.chat_messages m
              WHERE m.conversation_id = v_round.conversation_id
                AND m.attachment_kind = 'point'
                AND m.attachment_id = v_round.point_id
                AND m.deleted_at IS NULL
                AND m.created_at >= v_access_since
           )
         );
    END IF;
    IF v_text IS NULL THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object('kind', 'point', 'id', v_round.point_id, 'text', v_text);
  END IF;

  IF v_round.story_id IS NOT NULL THEN
    SELECT st.content INTO v_text
      FROM public.stories st
     WHERE st.id = v_round.story_id
       AND (
         st.visibility = 'public'
         OR st.author_id = v_uid
         OR EXISTS (
           SELECT 1 FROM public.chat_messages m
            WHERE m.conversation_id = v_round.conversation_id
              AND m.attachment_kind = 'story'
              AND m.attachment_id = v_round.story_id
              AND m.deleted_at IS NULL
              AND m.created_at >= v_access_since
         )
       );
    IF v_text IS NULL THEN
      RETURN NULL;
    END IF;
    RETURN jsonb_build_object('kind', 'story', 'id', v_round.story_id, 'text', v_text);
  END IF;

  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.lg_get_round_topic_preview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_get_round_topic_preview(uuid) TO authenticated;
