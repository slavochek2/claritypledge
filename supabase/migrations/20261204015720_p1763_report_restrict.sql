-- diffed against: 20261203153300_p1763_report_letters.sql (admin_decide_report)
-- P1763: restrict a person, and undo it.
-- client-safe: new table and functions; new triggers do nothing unless the person is restricted.
-- Nothing is copied or changed on the person's own rows, so undo is deleting one row.
-- Triggers lock busy tables. Give up after 2 seconds instead of holding people up; the install is then run again.
SET LOCAL lock_timeout = '2s';
CREATE TABLE public.account_restrictions (
  profile_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  restricted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_restrictions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_restrictions FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_restrict_person(p_profile_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_admin boolean;
BEGIN
  PERFORM public.assert_admin();
  SELECT COALESCE(p.is_admin, false) INTO v_admin FROM public.profiles p WHERE p.id = p_profile_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
  IF v_admin THEN RAISE EXCEPTION 'an admin cannot be restricted' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.account_restrictions (profile_id) VALUES (p_profile_id) ON CONFLICT DO NOTHING;
END $$;
CREATE FUNCTION public.admin_unrestrict_person(p_profile_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
  -- Serializes with admin_restrict_person, which locks the same row.
  PERFORM 1 FROM public.profiles p WHERE p.id = p_profile_id FOR UPDATE;
  -- Undo the decision first; the restriction stays while any other decision still asks for it.
  IF EXISTS (SELECT 1 FROM public.reports r WHERE r.reported_id = p_profile_id AND r.status = 'restricted') THEN
    RAISE EXCEPTION 'another decision still restricts this person' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.account_restrictions r WHERE r.profile_id = p_profile_id;
END $$;
REVOKE ALL ON FUNCTION public.admin_restrict_person(uuid), public.admin_unrestrict_person(uuid) FROM PUBLIC, anon, authenticated;

-- Answers only about the caller. The storage rule below needs it; the app may use it too.
CREATE FUNCTION public.am_i_restricted() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.account_restrictions r WHERE r.profile_id = auth.uid())
$$;
REVOKE ALL ON FUNCTION public.am_i_restricted() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.am_i_restricted() TO authenticated;

-- One rule for every content table. It asks who is acting (auth.uid()), so other people's writes are untouched.
--   TG_ARGV[0] author column, or '' for none. Used when nobody is signed in (server functions with the service
--              key, links opened signed out): a new row by a restricted author is refused then too.
--   TG_ARGV[1] columns that hold words or make words visible; an update is refused only if one changes.
--   TG_ARGV[2] 'words': a new row is refused only if one of those columns is filled.
CREATE FUNCTION public._restrict_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_who  uuid := v_uid;
  v_new  jsonb;
  v_old  jsonb;
  v_col  text;
  v_hit  boolean := false;
  v_ctx  text;
  c_end  constant text[] := ARRAY['sessionEnded', 'sessionEndedAt', 'joinerEnded', 'joinerEndedAt'];
BEGIN
  IF v_who IS NULL THEN
    IF TG_OP <> 'INSERT' OR TG_ARGV[0] = '' THEN RETURN NEW; END IF;
    v_who := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
  END IF;
  IF v_who IS NULL OR NOT EXISTS (SELECT 1 FROM public.account_restrictions r WHERE r.profile_id = v_who) THEN
    RETURN NEW;
  END IF;

  -- Deleting the account rewrites many of these tables. These lines are the names of the running functions,
  -- which a caller cannot set.
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx ~ '(^|\n)PL/pgSQL function (public\.)?erase_my_account\(\) line ' THEN RETURN NEW; END IF;

  v_new := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN v_old := to_jsonb(OLD); END IF;

  IF TG_TABLE_NAME = 'chat_messages' THEN
    -- Lines the system writes (calls, rounds, live transcripts), other authors' rows, and deleting a message.
    IF v_new ->> 'system_kind' IS NOT NULL OR v_new ->> 'deleted_at' IS NOT NULL
       OR (v_new ->> 'author_id')::uuid IS DISTINCT FROM v_who
       OR (v_uid IS NULL AND (v_new ->> 'is_transcription')::boolean) THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME = 'letter_deliveries' THEN
    -- Opening a letter creates a row too; only sending is refused.
    IF NOT EXISTS (SELECT 1 FROM public.clarity_letters l WHERE l.id = (v_new ->> 'letter_id')::uuid AND l.sender_id = v_who) THEN
      RETURN NEW;
    END IF;
  ELSIF v_uid IS NULL AND TG_TABLE_NAME IN ('stories', 'points') AND v_new ->> 'visibility' IS DISTINCT FROM 'public' THEN
    RETURN NEW; -- a background canvas run filling the person's own private draft
  END IF;

  FOREACH v_col IN ARRAY string_to_array(TG_ARGV[1], ',') LOOP
    IF TG_OP = 'INSERT' THEN
      v_hit := v_hit OR NULLIF(v_new ->> v_col, '') IS NOT NULL;
    ELSIF v_new -> v_col IS DISTINCT FROM v_old -> v_col
      AND NOT (v_col IN ('visibility', 'general_access') AND v_new ->> v_col IN ('private', 'restricted'))
      AND NOT (v_col = 'is_public' AND v_new ->> v_col = 'false')
      AND NOT (v_col = 'is_hidden' AND v_new ->> v_col = 'true')
      AND NOT (v_col = 'live_state' AND COALESCE(NULLIF(v_new -> v_col, 'null'), '{}') - c_end = COALESCE(NULLIF(v_old -> v_col, 'null'), '{}') - c_end) THEN
      v_hit := true;
    END IF;
  END LOOP;
  IF TG_OP = 'INSERT' AND COALESCE(TG_ARGV[2], '') <> 'words' THEN v_hit := true; END IF;
  IF NOT v_hit THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'account restricted' USING ERRCODE = '42501', HINT = 'p1763_restricted';
END $$;
REVOKE ALL ON FUNCTION public._restrict_guard() FROM PUBLIC, anon, authenticated;

-- Profile: an edit is refused. Sign-in also rewrites the profile (upsert_my_profile); there the old values stay,
-- so signing in and accepting new terms still work.
CREATE FUNCTION public._restrict_profile_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_ctx text;
BEGIN
  IF auth.uid() IS DISTINCT FROM OLD.id OR NOT EXISTS (SELECT 1 FROM public.account_restrictions r WHERE r.profile_id = OLD.id)
     -- Publishing a pledge is posting; withdrawing one stays allowed.
     OR NOT COALESCE(NEW.has_pledged AND OLD.has_pledged IS DISTINCT FROM true, false) AND (NEW.name, NEW.slug, NEW.role, NEW.linkedin_url, NEW.reason, NEW.avatar_color, NEW.avatar_url, NEW.avatar_provider, NEW.bio, NEW.banner_url, NEW.banner_mobile_url, NEW.banner_credit, NEW.links)
        IS NOT DISTINCT FROM
        (OLD.name, OLD.slug, OLD.role, OLD.linkedin_url, OLD.reason, OLD.avatar_color, OLD.avatar_url, OLD.avatar_provider, OLD.bio, OLD.banner_url, OLD.banner_mobile_url, OLD.banner_credit, OLD.links) THEN
    RETURN NEW;
  END IF;
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF v_ctx ~ '(^|\n)PL/pgSQL function (public\.)?erase_my_account\(\) line ' THEN RETURN NEW; END IF;
  IF v_ctx !~ '(^|\n)PL/pgSQL function (public\.)?upsert_my_profile\(jsonb\) line ' THEN
    RAISE EXCEPTION 'account restricted' USING ERRCODE = '42501', HINT = 'p1763_restricted';
  END IF;
  NEW.has_pledged := OLD.has_pledged; NEW.name := OLD.name; NEW.slug := OLD.slug; NEW.role := OLD.role; NEW.linkedin_url := OLD.linkedin_url;
  NEW.reason := OLD.reason; NEW.avatar_color := OLD.avatar_color; NEW.avatar_url := OLD.avatar_url;
  NEW.avatar_provider := OLD.avatar_provider; NEW.bio := OLD.bio; NEW.banner_url := OLD.banner_url;
  NEW.banner_mobile_url := OLD.banner_mobile_url; NEW.banner_credit := OLD.banner_credit; NEW.links := OLD.links;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._restrict_profile_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_restrict BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public._restrict_profile_guard();

DO $$
DECLARE r record; v_c text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    -- table, author column, columns with words, 'words' = only when filled, operations
    ('stories',                'author_id',          'content,image_url,video_url,video_quotes,banner_url,tags,visibility', '', 'IU'),
    ('story_versions',         '',                   'content', '', 'IU'),
    ('story_points',           '',                   '', '', 'I'),
    ('points',                 'first_validator_id', 'statement,tags,banner_url,visibility', '', 'IU'),
    ('point_positions',        'user_id',            'position,reasoning', '', 'IU'),
    ('point_chat_shares',      '',                   '', '', 'I'),
    ('point_chat_stories',     '',                   '', '', 'I'),
    ('chat_messages',          'author_id',          'body,transcript,attachment_id,forward_snapshot', '', 'IU'),
    ('chat_message_reactions', 'profile_id',         '', '', 'I'),
    ('clarity_docs',           'owner_id',           'title,visibility', '', 'IU'),
    ('doc_stories',            '',                   'point_config', '', 'IU'),
    ('clarity_letters',        'sender_id',          'status', '', 'IU'),
    ('letter_deliveries',      '',                   'receiver_name', '', 'I'),
    ('letter_story_snapshots', '',                   'point_config', '', 'I'),
    ('letter_predictions',     '',                   '', '', 'I'),
    ('letter_point_responses', '',                   '', '', 'I'),
    ('story_verifications',    'listener_id',        '', '', 'I'),
    ('story_explain_backs',    'recorder_id',        'text_fallback,audio_storage_path', '', 'IU'),
    ('badge_points',           'verified_by',        '', '', 'I'),
    ('clarity_agreements',     'creator_profile_id', 'terms_text,partner_email,partner_display_name,visibility', '', 'IU'),
    ('witnesses',              'profile_id',         'witness_name,witness_linkedin_url', '', 'IU'),
    ('events',                 'host_id',            'title,description,location,slug,banner_url,banner_mobile_url,links,trail_url,hike_details,is_hidden', '', 'IU'),
    ('event_private_info',     '',                   'group_chat_url', '', 'IU'),
    ('event_feedback',         'user_id',            'liked,improve', 'words', 'IU'),
    ('series_reviews',         'author_profile_id',  'quote,author_name', '', 'IU'),
    ('event_registration_answers', 'profile_id',     'hope', 'words', 'IU'),
    ('event_waitlist',         'profile_id',         'hope', 'words', 'IU'),
    ('event_hike_answers',     'profile_id',         'help_other', 'words', 'IU'),
    ('personal_ask_answers',   'user_id',            'detail', 'words', 'IU'),
    ('topic_candidates',       'created_by',         'title,why,video_url', '', 'IU'),
    ('topic_suggestions',      'user_id',            'body,link', '', 'IU'),
    ('topic_ratings',          'user_id',            'rating,is_public', '', 'IU'),
    ('calendar_source_suggestions', 'submitted_by',  'url,note', '', 'IU'),
    ('canvases',               '',                   'name,title,general_access', '', 'IU'),
    ('canvas_versions',        '',                   'name,published_at', '', 'IU'),
    ('canvas_audience',        '',                   '', '', 'I'),
    ('canvas_added_stories',   '',                   '', '', 'I'),
    ('canvas_drafts',          '',                   'canvas_name,version_name', '', 'IU'),
    ('canvas_draft_points',    '',                   '', '', 'I'),
    ('canvas_draft_material',  '',                   'text,label', '', 'IU'),
    ('clarity_sessions',       'creator_profile_id', 'creator_note,creator_name,live_state', '', 'IU'),
    ('clarity_live_invites',   '',                   '', '', 'I'),
    ('clarity_live_turns',     '',                   'transcript', '', 'I'),
    ('clarity_ideas',          '',                   'content', '', 'I'),
    ('clarity_demo_rounds',    '',                   'idea_text,paraphrase_text', '', 'I')
  ) v(t, author, cols, mode, ops) LOOP
    -- A misspelt column would silently guard nothing, so the migration stops instead.
    FOR v_c IN SELECT x FROM unnest(string_to_array(concat_ws(',', NULLIF(r.cols, ''), NULLIF(r.author, '')), ',')) x LOOP
      PERFORM 1 FROM pg_catalog.pg_attribute a
       WHERE a.attrelid = ('public.' || r.t)::regclass AND a.attname = v_c AND NOT a.attisdropped;
      IF NOT FOUND THEN RAISE EXCEPTION 'p1763: no column %.%', r.t, v_c; END IF;
    END LOOP;
    EXECUTE format('CREATE TRIGGER a_restrict BEFORE %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public._restrict_guard(%L, %L, %L)',
      CASE r.ops WHEN 'I' THEN 'INSERT' ELSE 'INSERT OR UPDATE' END, r.t, r.author, r.cols, r.mode);
  END LOOP;
END $$;
-- A letter sealed before the restriction is not mailed after it: the mail function must claim the delivery first.
CREATE FUNCTION public._restrict_mail_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.clarity_letters l JOIN public.account_restrictions r ON r.profile_id = l.sender_id WHERE l.id = NEW.letter_id) THEN
    RAISE EXCEPTION 'account restricted' USING ERRCODE = '42501', HINT = 'p1763_restricted';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public._restrict_mail_guard() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER a_restrict_mail BEFORE UPDATE OF notified_at ON public.letter_deliveries FOR EACH ROW
  WHEN (OLD.notified_at IS NULL AND NEW.notified_at IS NOT NULL) EXECUTE FUNCTION public._restrict_mail_guard();

CREATE TRIGGER a_restrict BEFORE INSERT ON public.chat_conversations FOR EACH ROW WHEN (NEW.kind = 'dm')
  EXECUTE FUNCTION public._restrict_guard('created_by', '', '');

-- Pictures uploaded straight to storage (the only client upload rule is the avatar one, P1418).
CREATE POLICY p1763_restricted_cannot_upload ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (NOT public.am_i_restricted());

-- One decision does its step and records it together: if the step fails, the report stays as it was.
CREATE OR REPLACE FUNCTION public.admin_decide_report(p_id uuid, p_status text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o public.reports;
BEGIN
  PERFORM public.assert_admin();
  IF p_status IS NULL OR p_status NOT IN ('open', 'no_action', 'restricted', 'removed') THEN
    RAISE EXCEPTION 'bad status' USING ERRCODE = '22023';
  END IF;
  -- One decision at a time, so two cannot each miss the other when they look for decisions still in force.
  PERFORM pg_advisory_xact_lock(hashtextextended('p1763:decide', 0));
  -- The same lock submit_report takes, so reopening cannot race a new report.
  PERFORM pg_advisory_xact_lock(hashtextextended('report:' || r.reporter_id::text, 0)) FROM public.reports r WHERE r.id = p_id;
  SELECT * INTO o FROM public.reports r WHERE r.id = p_id AND r.status <> 'already_gone' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE = '42501'; END IF;
  -- The reporter may have reported the same item again since; that newer report is the one to decide.
  IF p_status = 'open' AND EXISTS (SELECT 1 FROM public.reports n
     WHERE n.reporter_id = o.reporter_id AND n.kind = o.kind AND n.item_id = o.item_id AND n.status = 'open' AND n.id <> o.id) THEN
    RAISE EXCEPTION 'a newer report is open' USING ERRCODE = '23505';
  END IF;
  IF o.status = p_status THEN RETURN; END IF;
  -- The page only decides open reports; anything else is an old tab, which must not reverse a later decision.
  IF p_status <> 'open' AND o.status <> 'open' THEN RAISE EXCEPTION 'already decided' USING ERRCODE = '22023'; END IF;
  UPDATE public.reports r SET status = p_status, gone_at = NULL, decided_at = CASE WHEN p_status = 'open' THEN NULL ELSE now() END
   WHERE r.id = p_id;
  -- Undo what this decision did, unless another decision still asks for it.
  IF o.status = 'removed' AND NOT EXISTS (SELECT 1 FROM public.reports r WHERE r.kind = o.kind AND r.item_id = o.item_id AND r.status = 'removed') THEN
    PERFORM public.admin_restore_item(o.kind, o.item_id);
  ELSIF o.status = 'restricted' AND NOT EXISTS (SELECT 1 FROM public.reports r WHERE r.reported_id = o.reported_id AND r.status = 'restricted') THEN
    PERFORM public.admin_unrestrict_person(o.reported_id);
  END IF;
  IF p_status = 'removed' THEN PERFORM public.admin_remove_item(o.kind, o.item_id);
  ELSIF p_status = 'restricted' THEN PERFORM public.admin_restrict_person(o.reported_id);
  END IF;
END $$;

CREATE FUNCTION public.admin_list_restricted() RETURNS TABLE (profile_id uuid, restricted_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.assert_admin();
  RETURN QUERY SELECT r.profile_id, r.restricted_at FROM public.account_restrictions r ORDER BY r.restricted_at DESC LIMIT 500;
END $$;
REVOKE ALL ON FUNCTION public.admin_list_restricted() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_restricted(), public.admin_unrestrict_person(uuid) TO authenticated;
