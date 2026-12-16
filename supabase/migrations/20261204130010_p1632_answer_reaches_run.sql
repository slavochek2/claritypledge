-- client-safe: no column, name, argument or grant changes; only the bodies of two internal functions change. The client already reads `message_limit` from get_clarify_thread.
-- depends on 20261203170908_p1632_r1_review_fixes.sql and 20261203163122_p1632_b2_story_runs_and_publish.sql.
-- diffed against: 20261203163122_p1632_b2_story_runs_and_publish.sql (_clarify_message_limit), 20261203170908_p1632_r1_review_fixes.sql (_clarify_instruction).
-- existing function redefined: _clarify_message_limit, _clarify_instruction, _clarify_drafts_guess
-- Migration: P1632 round 22 (replaces the idea of 20261204130009). The spec says an answer to a Mirror question is new owner lines of up to 10,000 characters, so the takeaway answer (thread mode
--   ask_takeaway) accepts 10,000 AND reaches the point run whole. _clarify_message_limit goes back to 500 for the 'point' mode only (the 130009 body is undone), and _clarify_instruction no longer cuts an
--   answer (a draft with reply_text) to 500: it keeps up to 10,000. A typed point instruction, which has no reply_text and is refused above 500 by clarify_message, keeps its 500.
--   Worst case for the point run: +9,500 characters of input; the edge function's size estimate counts one token per non-ASCII character, so at most about +9,500 estimated tokens (the guard is 60,000).
--   Changed lines carry "P1632 r22".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- The longest message the thread's state accepts: 500 characters for a point (as today), 10,000 for an answer or a story correction.
CREATE OR REPLACE FUNCTION public._clarify_message_limit(p_root uuid, p_owner uuid)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT CASE WHEN public._clarify_thread_mode(p_root, p_owner) = 'point' THEN 500 ELSE 10000 END; -- P1632 r22
$function$;
REVOKE ALL ON FUNCTION public._clarify_message_limit(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_instruction(p_d public.clarify_drafts)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- P1632 r22: an ANSWER (a draft with reply_text: the takeaway answer, an answer to a question) reaches the run whole, up to the 10,000 characters the thread accepts; a typed point instruction keeps its 500
  -- an answer follows its posted message: gone when that is deleted, the new text when it was edited. A text with two lines that may start a speaker's turn never directs the model
  RETURN (SELECT left(x.t, CASE WHEN p_d.reply_text IS NOT NULL THEN 10000 ELSE 500 END) FROM (SELECT CASE WHEN p_d.reply_text IS NULL THEN p_d.instruction
                                                  ELSE COALESCE(public._clarify_reply_words(p_d), (SELECT m.body FROM public.chat_messages m WHERE m.id = p_d.reply_message_id AND m.author_id = p_d.owner_id AND m.deleted_at IS NULL)) END AS t) x
           WHERE p_d.instruction IS NOT NULL AND public._clarify_turn_lines(x.t) < 2);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_instruction(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- decision 30: a picked story that ends as an ask is the typed question, not a second round of guesses.
CREATE OR REPLACE FUNCTION public._clarify_drafts_guess()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.run_kind = 'guess' THEN
    NEW.is_press := false; -- a guess run is never a press (clarify_drafts_mark_press runs first)
  END IF;
  IF NEW.state = 'ask' AND NEW.guess_place IS NULL AND NEW.run_kind IS NULL AND NOT NEW.waiting AND NEW.guess_picked IS NULL -- P1632 r22: a story the owner picked an intention for asks the typed question, never guesses again
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'ask' OR OLD.waiting)
     AND public._clarify_verified(NEW.owner_id) THEN
    NEW.guess_place := CASE WHEN NEW.kind = 'story' THEN 'A' ELSE 'E' END;
    IF (public._clarify_guess_context(NEW) ->> 'usable')::boolean THEN
      NEW.run_kind := 'guess';
      NEW.guess_state := 'queued';
      NEW.guess_for := NEW.kind;
      NEW.spend_id := NULL;
      NEW.is_press := false;
    ELSE
      NEW.guess_place := NULL; -- no context: asked as before
    END IF;
  END IF;
  IF NEW.state = 'queued' AND NEW.run_kind IS NULL AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'queued') AND NEW.thread_root_id IS NOT NULL THEN
    PERFORM public._clarify_guess_end(NEW.thread_root_id, NEW.owner_id, NEW.id, true); -- P1632 r17: the owner moved on in THIS thread: only its waiting or running guess runs end
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_drafts_guess() FROM PUBLIC, anon, authenticated;
