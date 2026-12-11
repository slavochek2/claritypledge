-- Migration: P1822 review fixes (round 3): the Mirror's voice-note path asks the monthly allowance
-- Spec: features/p1822_plan_record_limits_and_upgrade_prompts.md
-- diffed against: 20261211105113_p1822_review_fixes.sql (_mirror_voice_start_reply), whose body was the P1631 newest
--   (20261110170000) plus an early-return block. That block sat between the canvas-thread check and the job insert,
--   breaking the text P1536's migration test pins. Same behaviour, written into the insert itself: the job is only
--   inserted while _plan_mirror_allowed(owner) holds. A job that already exists is found exactly as before.
-- client-safe: trigger function body only; no signature or grant change.

CREATE OR REPLACE FUNCTION public._mirror_voice_start_reply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner  uuid;
  v_job    uuid;
  v_url    text;
  v_secret text;
  v_jwt    text;
BEGIN
  SELECT c.owner_id INTO v_owner
    FROM public.chat_conversations c
   WHERE c.id = NEW.conversation_id AND c.kind = 'mirror';
  -- P1631: the Mirror stays quiet in Clarify-draft threads too (the thread marker, see mirror_request_reply). Placed before the owner check so the P1536 edit below (the canvas rule directly after
  -- that check) stays one contiguous text, which p1536-draft-versions-migration.test.ts pins in the newest definition.
  IF EXISTS (SELECT 1 FROM public.clarify_threads ct -- P1631
              WHERE ct.root_id = COALESCE(NEW.thread_root_id, NEW.id)) THEN -- P1631
    RETURN NEW; -- P1631
  END IF; -- P1631
  IF v_owner IS NULL OR NEW.author_id IS DISTINCT FROM v_owner
     OR NEW.context_conversation_id IS NOT NULL OR NEW.deleted_at IS NOT NULL
     OR btrim(COALESCE(NEW.transcript, '')) = '' THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.canvas_drafts d
              WHERE d.thread_root_id = COALESCE(NEW.thread_root_id, NEW.id)) THEN
    RETURN NEW; -- P1536: the mirror stays quiet in canvas threads
  END IF;

  BEGIN
    INSERT INTO public.mirror_jobs (owner_id, kind, trigger_message_id, context_conversation_id)
    SELECT v_owner, 'reply', NEW.id, NULL
     WHERE public._plan_mirror_allowed(v_owner)  -- P1822: past the month's allowance, no new job
    ON CONFLICT (trigger_message_id) WHERE trigger_message_id IS NOT NULL DO NOTHING;
    SELECT j.id INTO v_job FROM public.mirror_jobs j
     WHERE j.trigger_message_id = NEW.id AND j.state = 'queued';
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_mirror_voice_start_reply: job not created (sqlstate %), transcript write kept', SQLSTATE;
    RETURN NEW;
  END;
  IF v_job IS NULL THEN
    RETURN NEW; -- already running, done, failed or cancelled: nothing to start
  END IF;

  -- A SEPARATE block: a failed dispatch must not roll back the queued job above. A queued job that never
  -- runs is still visible to the owner (the client's job check turns it into "failed, Try again").
  BEGIN
    SELECT decrypted_secret INTO v_url    FROM vault.decrypted_secrets WHERE name = 'mirror_reply_url';
    SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'mirror_internal_secret';
    SELECT decrypted_secret INTO v_jwt    FROM vault.decrypted_secrets WHERE name = 'chat_voice_anon_key';
    IF v_url IS NULL OR v_secret IS NULL OR v_jwt IS NULL THEN
      RAISE WARNING '_mirror_voice_start_reply: vault config missing (url: %, secret: %, jwt: %), job left queued',
        (v_url IS NOT NULL), (v_secret IS NOT NULL), (v_jwt IS NOT NULL);
      RETURN NEW;
    END IF;
    PERFORM net.http_post(
      url     := v_url,
      headers := jsonb_build_object(
                   'Content-Type',      'application/json',
                   'Authorization',     'Bearer ' || v_jwt,
                   'x-mirror-internal', v_secret),
      body    := jsonb_build_object('job_id', v_job),
      timeout_milliseconds := 60000);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING '_mirror_voice_start_reply: dispatch failed (sqlstate %), job left queued', SQLSTATE;
  END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public._mirror_voice_start_reply() FROM PUBLIC, anon, authenticated;
