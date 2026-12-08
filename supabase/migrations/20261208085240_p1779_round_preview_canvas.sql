-- diffed against: 20261206100000_p1779_canvas_points_in_rounds.sql (lg_get_round_topic_preview)
-- change: for a canvas round, a viewer who can open the canvas also gets 'canvas' {owner_id, name, owner_name,
--           position}; everyone else gets 'canvas': null. Adds a key only; existing callers ignore it.
-- client-safe: adds an optional key to a jsonb answer; the deployed client reads kind/id/text only.
-- P1779 founder UAT: the listener of a canvas round can take a position on the point.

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
  v_canvas       jsonb;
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
      -- Founder UAT: a player who can open the canvas takes a position through the canvas's own checked write,
      -- so they are told which canvas (owner and name) and their own position. Nobody else learns the canvas.
      IF v_text IS NOT NULL AND public._canvas_can_read(v_canvas_id, v_uid) THEN
        SELECT jsonb_build_object(
                 'owner_id', c.owner_id, 'name', c.name, 'owner_name', pr.name,
                 'position', (SELECT pp.position::text FROM public.point_positions pp WHERE pp.point_id = v_round.point_id AND pp.user_id = v_uid))
          INTO v_canvas
          FROM public.canvases c
          LEFT JOIN public.profiles pr ON pr.id = c.owner_id
         WHERE c.id = v_canvas_id;
      END IF;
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
    RETURN jsonb_build_object('kind', 'point', 'id', v_round.point_id, 'text', v_text, 'canvas', v_canvas);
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
