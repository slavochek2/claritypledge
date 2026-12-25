-- P1927 review fixes (round 1 of the /finish review, 20261225170353 not yet on prod).
--
--   1. A cancellation's promotion locks the event row BEFORE it reads the waiting list. Reading first missed a join that
--      had already counted the leaving person and not yet committed: nobody was promoted and nothing repaired it.
--   2. The P1763 guard lets a promotion (or the host's Add) copy the waiting person's own answers. It judges the actor
--      (auth.uid()), who is whoever freed the place, so a restricted canceller's cancellation rolled back.
--   3. register_for_event follows the refusal order (already before cancelled) and the one full rule (the host is never
--      refused as full), like every other registration RPC.
--   4. The six-argument join_event_waitlist, kept for a page opened before the deploy, becomes a wrapper over
--      join_waiting_list: the same refusal order, the past cutoff, and a cleared skip reason.
--   5. Owed emails: claimed one at a time by the sender (p_after, so a row that just failed waits for the next call),
--      voided once the event has started (no confirmation is sent then, so 'sent' would be false), and a 'sending' row
--      older than an hour is closed as sent (its result is unknown: never sent twice). finish_promotion_email refuses
--      a NULL outcome with its own error.
--
-- diffed against: each redefined function's latest earlier definition:
--   _restrict_guard                 20261204015720_p1763_report_restrict.sql (one bypass line added, nothing removed)
--   _event_rsvps_promote_on_delete  20261225170353_p1927_waiting_list_every_limited_event.sql
--   register_for_event              20261225170353_p1927_waiting_list_every_limited_event.sql
--   join_event_waitlist             20261106150000_p1529_review_fixes_waitlist.sql
--   claim_promotion_emails          20261225170353_p1927_waiting_list_every_limited_event.sql (replaced: new argument)
--   finish_promotion_email          20261225170353_p1927_waiting_list_every_limited_event.sql
--
-- client-safe: client RPC names and arguments are unchanged. join_event_waitlist keeps its return values; a removed person
-- still gets the same 42501, and a past event now raises 'this event is over' (an old page shows its error toast).
-- claim_promotion_emails is called only by the edge function deployed with this change (service_role only).

BEGIN;

-- 1. Lock first, then read the list.
CREATE OR REPLACE FUNCTION public._event_rsvps_promote_on_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_event public.events%ROWTYPE;
BEGIN
  -- The event row lock comes before the waiting-list read: a join holds it from its count to its commit, so after the
  -- lock its entry is visible, and a join that comes later counts this place as free.
  SELECT * INTO v_event FROM public.events e WHERE e.id = OLD.event_id FOR UPDATE;
  IF FOUND AND v_event.max_attendees IS NOT NULL AND v_event.host_id IS DISTINCT FROM OLD.profile_id
     AND EXISTS (SELECT 1 FROM public.event_waitlist w WHERE w.event_id = OLD.event_id) THEN
    PERFORM public._event_promote(OLD.event_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public._event_rsvps_promote_on_delete() FROM PUBLIC, anon, authenticated;

-- 2. The P1763 guard, with the promotion's copy let through.
CREATE OR REPLACE FUNCTION public._restrict_guard() RETURNS trigger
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
  -- P1927: a promotion (or the host's Add) copies the waiting person's own answers, already checked by this guard when
  -- they joined (event_waitlist carries it), into the registration tables. The actor is whoever freed the place, not
  -- the author, so the actor's restriction must not refuse the copy and roll back their own cancellation or removal.
  IF v_ctx ~ '(^|\n)PL/pgSQL function (public\.)?_waitlist_seat\(uuid,uuid,boolean\) line ' THEN RETURN NEW; END IF;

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

-- 3. register_for_event: the refusal order and the one full rule.
CREATE OR REPLACE FUNCTION public.register_for_event(
  p_slug text, p_participation text, p_phone text, p_hope text, p_recording_accepted boolean, p_observer_prep text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event public.events%ROWTYPE;
  v_already boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in to register' USING ERRCODE = '42501';
  END IF;
  IF p_recording_accepted IS NOT TRUE THEN
    RAISE EXCEPTION 'accepting transcription is a condition of this event' USING ERRCODE = '22023';
  END IF;
  IF p_participation = 'observer' AND p_observer_prep IS NULL THEN
    RAISE EXCEPTION 'choose where you will prepare' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_event FROM public.events e WHERE e.slug = p_slug FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF public._event_flow(v_event.id) <> 'sales-mastermind' THEN
    RAISE EXCEPTION 'this event does not ask questions' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.event_removals x WHERE x.event_id = v_event.id AND x.user_id = v_uid) THEN
    RAISE EXCEPTION 'registration is closed for you on this event' USING ERRCODE = '42501';
  END IF;
  -- Refusal precedence (P1927 invariant): removed → already registered → cancelled → full.
  v_already := EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = v_event.id AND r.profile_id = v_uid);
  IF v_event.status = 'cancelled' THEN
    RETURN CASE WHEN v_already THEN 'already' ELSE 'cancelled' END;
  END IF;
  -- The one full rule (the seat trigger's): the host's own registration is never refused as full.
  IF NOT v_already AND v_uid IS DISTINCT FROM v_event.host_id
     AND public._event_is_full(v_event.id, v_event.max_attendees, v_event.host_id) THEN
    RETURN 'full';
  END IF;

  -- The CHECKs reject an unknown participation, phone or prep value (nothing is saved).
  INSERT INTO public.event_registration_answers AS a
    (event_id, profile_id, participation, observer_prep, phone, hope, recording_accepted_at)
  VALUES (v_event.id, v_uid, p_participation,
          CASE WHEN p_participation = 'observer' THEN p_observer_prep END,
          p_phone, NULLIF(btrim(COALESCE(p_hope, '')), ''), now())
  ON CONFLICT (event_id, profile_id) DO UPDATE
    SET participation = EXCLUDED.participation, observer_prep = EXCLUDED.observer_prep, phone = EXCLUDED.phone,
        hope = EXCLUDED.hope, recording_accepted_at = EXCLUDED.recording_accepted_at, updated_at = now();

  IF v_already THEN
    RETURN 'already';
  END IF;
  INSERT INTO public.event_rsvps (event_id, profile_id) VALUES (v_event.id, v_uid);
  -- A place replaces a waiting-list entry; the person is not on both.
  DELETE FROM public.event_waitlist w WHERE w.event_id = v_event.id AND w.profile_id = v_uid;
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.register_for_event(text, text, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_for_event(text, text, text, text, boolean, text) TO authenticated;

-- 4. The old mastermind join, for a page opened before the deploy: one join, one order.
CREATE OR REPLACE FUNCTION public.join_event_waitlist(
  p_slug text, p_participation text, p_phone text, p_hope text, p_recording_accepted boolean, p_observer_prep text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'sign in to join the waiting list' USING ERRCODE = '42501';
  END IF;
  -- Its old contract: the mastermind only (the flow does not change under a page).
  IF EXISTS (SELECT 1 FROM public.events e WHERE e.slug = p_slug AND public._event_flow(e.id) <> 'sales-mastermind') THEN
    RAISE EXCEPTION 'this event has no waiting list' USING ERRCODE = '22023';
  END IF;
  v_result := public.join_waiting_list(p_slug, jsonb_build_object(
    'participation', p_participation, 'observer_prep', p_observer_prep, 'phone', p_phone, 'hope', p_hope,
    'recording_accepted', p_recording_accepted));
  -- The old page knows a removal as this 42501 and has no 'past' answer.
  IF v_result = 'closed' THEN
    RAISE EXCEPTION 'not authorized for this event' USING ERRCODE = '42501';
  END IF;
  IF v_result = 'past' THEN
    RAISE EXCEPTION 'this event is over' USING ERRCODE = '22023', HINT = 'past';
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.join_event_waitlist(text, text, text, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_event_waitlist(text, text, text, text, boolean, text) TO authenticated;

-- 5. Owed emails, one claim at a time.
DROP FUNCTION IF EXISTS public.claim_promotion_emails(uuid, integer);
CREATE OR REPLACE FUNCTION public.claim_promotion_emails(p_event uuid DEFAULT NULL, p_limit integer DEFAULT 1, p_after bigint DEFAULT 0)
RETURNS TABLE (id bigint, event_id uuid, profile_id uuid, attempts smallint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- A row claimed over an hour ago and never finished had an unknown result: closed as sent, never sent again.
  UPDATE public.event_promotion_emails o SET status = 'sent', finished_at = now(), last_error = 'result unknown (claim expired)'
   WHERE o.status = 'sending' AND o.claimed_at < now() - interval '1 hour' AND (p_event IS NULL OR o.event_id = p_event);
  UPDATE public.event_promotion_emails o SET status = 'void', finished_at = now(), last_error = 'no longer registered'
   WHERE o.status = 'pending' AND (p_event IS NULL OR o.event_id = p_event)
     AND (NOT EXISTS (SELECT 1 FROM public.event_rsvps r WHERE r.event_id = o.event_id AND r.profile_id = o.profile_id)
          OR EXISTS (SELECT 1 FROM public.events e WHERE e.id = o.event_id AND e.status = 'cancelled'));
  -- The confirmation is sent only before the start, so an owed email after it is void, not 'sent'.
  UPDATE public.event_promotion_emails o SET status = 'void', finished_at = now(), last_error = 'event already started'
   WHERE o.status = 'pending' AND (p_event IS NULL OR o.event_id = p_event)
     AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = o.event_id AND e.datetime <= now());
  RETURN QUERY
  UPDATE public.event_promotion_emails o
     SET status = 'sending', claimed_at = now(), attempts = o.attempts + 1
   WHERE o.id IN (SELECT q.id FROM public.event_promotion_emails q
                   WHERE q.status = 'pending' AND (p_event IS NULL OR q.event_id = p_event) AND q.id > COALESCE(p_after, 0)
                   ORDER BY q.id LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 1), 100))
                   FOR UPDATE SKIP LOCKED)
  RETURNING o.id, o.event_id, o.profile_id, o.attempts;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_promotion_emails(uuid, integer, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_promotion_emails(uuid, integer, bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.finish_promotion_email(p_id bigint, p_outcome text, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'void', 'failed') THEN
    RAISE EXCEPTION 'unknown outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.event_promotion_emails o
     SET status = CASE WHEN p_outcome = 'failed' AND o.attempts < 3 THEN 'pending' ELSE p_outcome END,
         finished_at = CASE WHEN p_outcome = 'failed' AND o.attempts < 3 THEN NULL ELSE now() END,
         last_error = left(p_error, 500)
   WHERE o.id = p_id AND o.status = 'sending';
END;
$$;
REVOKE ALL ON FUNCTION public.finish_promotion_email(bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_promotion_email(bigint, text, text) TO service_role;

COMMIT;
