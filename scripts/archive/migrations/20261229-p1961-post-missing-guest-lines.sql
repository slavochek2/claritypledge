-- P1961, one-time repair of the one meeting whose guest's words were never posted. PRODUCTION WRITE: run only after the founder's yes,
-- and only once 20261229141556_p1961_words_of_people_who_left.sql is live there (without it the step below posts nothing and stops).
-- Adds the missing lines from transcribe_clean_texts to the session's existing thread, then puts the thread in spoken order: a line's
-- place is its created_at, and the host's lines are already there. Only created_at of this one job's lines changes; no text does.
-- Safe to run twice. Any surprise raises, and nothing is kept.
DO $repair$
DECLARE
  c_job  CONSTANT uuid := '2f26b82c-ec1e-4a92-8663-3b47b31afb1a';
  v_root uuid;
  v_base timestamptz;
  v_want integer;
  v_have integer;
BEGIN
  PERFORM 1 FROM public.transcribe_round_clean_jobs j WHERE j.id = c_job AND j.status = 'completed' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'p1961 repair: the job is not there or not completed'; END IF;
  SELECT t.root_message_id, m.created_at INTO v_root, v_base
    FROM public.transcribe_round_clean_jobs j
    JOIN public.transcribe_session_threads t ON t.room_id = j.room_id
    JOIN public.chat_messages m ON m.id = t.root_message_id AND m.deleted_at IS NULL
   WHERE j.id = c_job;
  IF v_root IS NULL THEN RAISE EXCEPTION 'p1961 repair: the thread is gone'; END IF;

  PERFORM public._post_clean_round_item(x.job_id, x.member_id, x.chunk_ms, x.text)
     FROM (SELECT t.* FROM public.transcribe_clean_texts t
            WHERE t.job_id = c_job
              AND NOT EXISTS (SELECT 1 FROM public.transcribe_round_clean_posts p
                               WHERE p.job_id = t.job_id AND p.member_id = t.member_id AND p.chunk_ms = t.chunk_ms)
            ORDER BY t.chunk_ms, t.member_id) x;

  SELECT count(*) INTO v_want FROM public.transcribe_clean_texts t WHERE t.job_id = c_job;
  SELECT count(*) INTO v_have FROM public.transcribe_round_clean_posts p
    JOIN public.chat_messages m ON m.id = p.chat_message_id AND m.thread_root_id = v_root WHERE p.job_id = c_job;
  IF v_have <> v_want THEN RAISE EXCEPTION 'p1961 repair: % of % lines in the thread', v_have, v_want; END IF;

  UPDATE public.chat_messages m SET created_at = v_base + o.n * interval '1 millisecond'
    FROM (SELECT p.chat_message_id AS id, row_number() OVER (ORDER BY p.chunk_ms, p.member_id) AS n
            FROM public.transcribe_round_clean_posts p WHERE p.job_id = c_job) o
   WHERE m.id = o.id;
END;
$repair$;
SELECT count(*) AS lines, count(DISTINCT m.author_id) AS speakers,
       bool_and(m.created_at > r.created_at) AS after_root
  FROM public.transcribe_round_clean_posts p
  JOIN public.chat_messages m ON m.id = p.chat_message_id JOIN public.chat_messages r ON r.id = m.thread_root_id
 WHERE p.job_id = '2f26b82c-ec1e-4a92-8663-3b47b31afb1a';
