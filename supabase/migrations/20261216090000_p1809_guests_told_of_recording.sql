-- Migration: P1809 D14 — guests are told a call is recorded; two gaps closed in giving a seat back after sign-up
-- Spec: features/p1809_meeting_placeholder_guests.md
-- diffed against: 20261214163515_p1809_guests_held_accounts.sql (_held_functions), 20261208135956_p1748_meeting_chats.sql
--   (circle_decline), 20261216050100_p1809_sign_up_keeps_the_meeting.sql (_held_restore_seats). Every change carries "D14".
--
-- 1. Studio recording (P1799) reached main after the guest gate was written, so the gate refused its reads and a guest was not told.
-- 2. A refusal lived only on the request row, which a new link deletes.
-- 3. A meeting whose host has left has no host while only guests are in it; a guest who signed up afterwards would have become it.
--
-- client-safe: no signature or answer changes; guests gain three calls the app already makes.
-- Rollback: re-apply the three functions from the files above.

SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public._held_functions()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$ SELECT ARRAY[
  -- the door and the meeting
  'guest_enter', 'circle_peek', 'circle_ask', 'circle_cancel_ask', 'circle_info', 'circle_members', 'circle_guests', 'circle_leave',
  -- their own account
  'get_profile_by_id', 'get_my_blocks', 'erase_my_account',
  -- the chat
  'get_my_chats', 'send_chat_message', 'edit_chat_message', 'delete_chat_message', 'add_chat_reaction', 'remove_chat_reaction',
  'mark_chat_read', 'get_thread_stats', 'list_chat_points', 'my_chat_bound_story_ids', 'point_chat_shared',
  -- the call
  'chat_calls_mine', 'chat_call_offered', 'chat_call_plan_state', 'chat_call_still_here'
  -- P1809 D14: studio recording (P1799). Everyone in a recorded call is told, and may stop it; a guest's device records nothing,
  -- so joining a recording, its spans and its uploads stay closed
  ,'get_call_recording_live', 'call_recording_present', 'call_recording_stop'
  ,'chat_my_access', 'circle_event_text', 'set_chat_state',
  -- transcription of the meeting (joining or opening a recording outside a chat is refused by a trigger, section 5)
  'get_chat_live_transcription', 'get_chat_transcription_processing', 'get_transcribe_room_by_code', 'guest_recording_session', 'enter_transcribe_room',
  'join_transcribe_room', 'touch_transcribe_room_capture', 'end_transcribe_room_capture', 'reserve_room_chunk_number',
  'reserve_room_chunk_number_after_gap', 'report_audio_flushed', 'get_my_room_transcription_states', 'get_my_transcript_thread',
  'get_my_clean_transcript', 'get_my_clean_transcript_sections',
  -- the Mirror agent and Clarify (the person's own Mirror; both read a chat only through _chat_access_since)
  'mirror_ask', 'mirror_request_reply', 'set_mirror_gender', 'get_clarify_thread', 'get_clarify_topics', 'clarify_topic_pick',
  'clarify_start', 'clarify_start_chat', 'clarify_start_recording', 'clarify_chat_message', 'clarify_message', 'clarify_another',
  'clarify_retry', 'clarify_mark_failed', 'clarify_guess_pick', 'clarify_tick_lines', 'clarify_draft_counts', 'clarify_draft_edit',
  'clarify_draft_delete', 'clarify_set_visibility', 'clarify_publish', 'clarify_story_edit', 'clarify_story_publish',
  -- listening rounds in the meeting's call
  'lg_get_chat_optins', 'lg_set_chat_optin', 'lg_start_round', 'lg_accept_round', 'lg_decline_round', 'lg_cancel_round',
  'lg_end_round', 'lg_submit_rating', 'lg_update_slider', 'lg_ring_bell', 'lg_get_round_badge', 'lg_get_round_topic_preview',
  'lg_list_canvas_round_points', 'get_my_open_round_seat', 'get_my_round_threads'
]::text[] $$;

CREATE OR REPLACE FUNCTION public._held_restore_seats(p_uid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET lock_timeout = '3s'
AS $$
DECLARE v_conv uuid;
BEGIN
  IF public._circle_barred(p_uid) THEN RETURN; END IF;
  FOR v_conv IN
    SELECT m.conversation_id FROM public.chat_circle_members m WHERE m.profile_id = p_uid AND m.left_at IS NOT NULL ORDER BY 1
  LOOP
    BEGIN
      -- The same order of locks as circle_let_in: the chat, then the pairs.
      PERFORM 1 FROM public.chat_conversations c WHERE c.id = v_conv AND c.kind = 'circle' AND c.closed_at IS NULL FOR UPDATE;
      CONTINUE WHEN NOT FOUND;
      -- D14: the host left for good while guests were still in. Whoever came back would become the host of it.
      CONTINUE WHEN public._circle_host(v_conv) IS NULL;
      CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.chat_circle_members m
                                 WHERE m.conversation_id = v_conv AND m.profile_id = p_uid AND m.left_at IS NOT NULL
                                   AND (m.removed_at IS NULL OR m.removed_at < m.joined_at));
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.chat_circle_requests r
                             WHERE r.conversation_id = v_conv AND r.profile_id = p_uid AND r.status = 'declined');
      PERFORM public._circle_lock_pairs(v_conv, p_uid);
      CONTINUE WHEN public._circle_blocked_with_member(v_conv, p_uid);
      CONTINUE WHEN public._circle_count(v_conv) >= public._circle_cap();
      PERFORM public._circle_add(v_conv, p_uid, 'link');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'P1809: seat in % not restored for %: %', v_conv, p_uid, SQLERRM;
    END;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public._held_restore_seats(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.circle_decline(p_conversation uuid, p_profile uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM 1 FROM public.chat_conversations c WHERE c.id = p_conversation AND c.kind = 'circle' FOR UPDATE;
  IF v_uid IS NULL OR public._circle_host(p_conversation) IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'chat: only the host can do this' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_circle_requests r SET status = 'declined', decided_at = now()
   WHERE r.conversation_id = p_conversation AND r.profile_id = p_profile AND r.status = 'waiting';
  -- P1809 D14: the request row goes when the host makes a new link, so the refusal is kept on the old seat too.
  IF FOUND THEN
    UPDATE public.chat_circle_members m SET removed_at = now()
     WHERE m.conversation_id = p_conversation AND m.profile_id = p_profile AND m.left_at IS NOT NULL;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.circle_decline(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.circle_decline(uuid, uuid) TO authenticated;
