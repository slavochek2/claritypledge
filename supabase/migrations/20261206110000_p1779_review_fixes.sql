-- P1779 review fixes (round 1).
-- client-safe: no signature changes; lg_list_canvas_round_points only adds a 'visibility' key to each item.
-- diffed against: 20261206100000_p1779_canvas_points_in_rounds.sql
-- 1. A deleted canvas no longer deletes the round's canvas link: canvas_id becomes NULL, so the round stays a canvas
--    round and fails closed (lg_accept_round refuses: _lg_canvas_pick_ok(NULL, ...) is false; the preview shows the point
--    only when it is public: _canvas_can_read(NULL, ...) is false). With CASCADE the link vanished, the accept skipped
--    the check and the preview fell back to the chat rules.
-- 2. The listing's candidates are scoped to canvases that could admit the caller, not every shared canvas.
-- 3. The switch is STABLE, not IMMUTABLE, so turning it off is never folded into a cached plan.

ALTER TABLE public.call_listening_round_canvases ALTER COLUMN canvas_id DROP NOT NULL;
ALTER TABLE public.call_listening_round_canvases DROP CONSTRAINT IF EXISTS call_listening_round_canvases_canvas_id_fkey;
ALTER TABLE public.call_listening_round_canvases
  ADD CONSTRAINT call_listening_round_canvases_canvas_id_fkey
  FOREIGN KEY (canvas_id) REFERENCES public.canvases(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public._lg_canvas_points_on()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION public._lg_canvas_points_on() FROM PUBLIC, anon, authenticated;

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
    -- Review fix: only canvases the CALLER could be admitted to (owned by one of the two, or with an entry that names
    -- the caller, a group they belong to, or an event they host or registered for). A superset of what the caller can
    -- open; _canvas_can_read below decides. Never every shared canvas on the platform.
    SELECT c.id, c.owner_id, c.name, c.title
      FROM public.canvases c
     WHERE c.owner_id IN (v_uid, p_listener_id)
        OR EXISTS (
          SELECT 1 FROM public.canvas_audience a
           WHERE a.canvas_id = c.id
             AND (
               (a.kind = 'person' AND a.profile_id = v_uid)
               OR (a.kind = 'group' AND EXISTS (SELECT 1 FROM public.membership m WHERE m.org_id = a.org_id AND m.user_id = v_uid))
               OR (a.kind = 'event' AND (
                     EXISTS (SELECT 1 FROM public.events e WHERE e.id = a.event_id AND e.host_id = v_uid)
                     OR EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = a.event_id AND r.profile_id = v_uid)))
             )
        )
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
           p.id AS point_id, p.statement, p.created_at, p.visibility,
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
           'has_position', h.has_position, 'created_at', h.created_at, 'visibility', h.visibility
         ) ORDER BY h.published_at DESC, h.canvas_id, h.created_at, h.point_id) FILTER (WHERE h.rn <= 50), '[]'::jsonb),
         COUNT(*) > 50
    INTO v_items, v_more
    FROM (SELECT hits.*, row_number() OVER (ORDER BY hits.published_at DESC, hits.canvas_id, hits.created_at, hits.point_id) AS rn FROM hits) h;

  RETURN jsonb_build_object('items', v_items, 'has_more', COALESCE(v_more, false));
END;
$$;
REVOKE ALL ON FUNCTION public.lg_list_canvas_round_points(uuid, uuid, text, text[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lg_list_canvas_round_points(uuid, uuid, text, text[], integer) TO authenticated;

