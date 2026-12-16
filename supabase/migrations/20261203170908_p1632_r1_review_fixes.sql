-- client-safe: for the client and edge function deployed TODAY, as long as no story thread is started before the new edge function is deployed. Every client function keeps its name, arguments and
--   return fields; the new refusal codes (partner_gone, story_deleted) arise only for rows today's client never makes; the six new columns are granted to no client role.
--   NOT safe: calling clarify_start_story while the old edge function still serves runs. A story thread queues a story run the old function cannot handle, and its reserved spend is charged.
--   Deploy order: this migration, then the edge function, then the client.
-- existing function redefined: _clarify_parse_speakers, _clarify_source_make, _clarify_has_label, _clarify_label_blocks, _clarify_split_rows, _clarify_owner_line_ok,
--   _clarify_reason_rows, _clarify_line_text, _clarify_offer_second, _clarify_story_message, _clarify_story_begin, clarify_story_publish, _clarify_draft_story_json,
--   _clarify_source_expire, clarify_message, clarify_draft_delete, _clarify_begin, _clarify_complete_run, _clarify_topics_store, clarify_publish
--   and _clarify_story_is_latest, _clarify_cited_file_lines, _clarify_topic_rows,_clarify_story_complete,_clarify_full_text, clarify_start_file, _clarify_begin_file, _clarify_begin_topic, _clarify_story_draft_new, clarify_tick_lines, clarify_another
-- function dropped (nothing uses it): _clarify_line_label, _clarify_strip_labels, clarify_not_you (client; never used outside TEST)
-- new function (internal): _clarify_may_direct,_clarify_label_core, _clarify_text_labels, _clarify_reply_words, _clarify_instruction, _clarify_reply_held, _clarify_reply_wait, _clarify_turn_lines, _clarify_other_ticks, _clarify_may_repeat,_clarify_draft_sources (trigger)
-- Migration: P1632, fixes after the first database review. Each body is the newest one, copied; a changed line carries "P1632 r1".
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md

-- 1. storage -----------------------------------------------------------------------------------------------------------------------------------

ALTER TABLE public.clarify_drafts
  ADD COLUMN IF NOT EXISTS source_ids uuid[] NOT NULL DEFAULT '{}', -- every file or pasted conversation whose words this draft was made from (kept by the trigger below)
  ADD COLUMN IF NOT EXISTS partner_lost boolean NOT NULL DEFAULT false, -- the partner was gone at Publish: the link was dropped and the card says so
  ADD COLUMN IF NOT EXISTS reply_message_id uuid, -- the posted message reply_text was typed in
  ADD COLUMN IF NOT EXISTS owes_takeaway boolean NOT NULL DEFAULT false; -- a story whose press found no claim: once published, the owner is asked what they took from it. Every version of the story carries it
UPDATE public.clarify_drafts d SET owes_takeaway = true -- the stories made before this column
 WHERE d.kind = 'story' AND d.story_published_at IS NULL AND NOT d.owes_takeaway
   AND EXISTS (SELECT 1 FROM public.clarify_drafts b WHERE b.id = d.basis_draft_id AND b.kind = 'point' AND b.state = 'refused');
ALTER TABLE public.clarify_source_lines ADD COLUMN IF NOT EXISTS end_pos integer; -- how many characters of the file come up to the end of this line, labels and line breaks included (server only, as speaker)
ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS has_reasons boolean NOT NULL DEFAULT false; -- the press that made this set returned reasons
UPDATE public.clarify_sources s SET mode = 'tick' WHERE s.mode = 'owner_named'; -- no source picks its owner's lines any more
CREATE INDEX IF NOT EXISTS clarify_drafts_source_ids ON public.clarify_drafts USING gin (source_ids);

-- Keeps clarify_drafts.source_ids: the sources of the lines a draft read, and those of the drafts it was made from. It only adds; the 30-day expiry removes.
CREATE OR REPLACE FUNCTION public._clarify_draft_sources()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_lines uuid[] := NEW.sent_ids || NEW.owner_line_ids || NEW.ticked_line_ids || NEW.reason_line_ids || NEW.plan_lines;
  v_from  uuid[] := ARRAY[NEW.basis_draft_id, NEW.prior_draft_id, NEW.refine_target_id, NEW.plan_group];
BEGIN
  IF TG_OP = 'UPDATE' THEN -- a parent is read when the draft gets it, so a published parent that was cleaned at expiry is not read again
    v_from := ARRAY(SELECT u FROM unnest(v_from) u WHERE u IS NOT NULL AND NOT (u = ANY (array_remove(ARRAY[OLD.basis_draft_id, OLD.prior_draft_id, OLD.refine_target_id, OLD.plan_group], NULL))));
  END IF;
  NEW.source_ids := ARRAY(
    SELECT u FROM unnest(NEW.source_ids) u
    UNION SELECT NEW.source_file_id WHERE NEW.source_file_id IS NOT NULL
    UNION SELECT l.source_id FROM public.clarify_source_lines l WHERE l.id = ANY (v_lines) AND l.owner_id = NEW.owner_id
    UNION SELECT unnest(d.source_ids) FROM public.clarify_drafts d WHERE d.id = ANY (v_from) AND d.owner_id = NEW.owner_id);
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_sources() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS clarify_drafts_sources ON public.clarify_drafts;
CREATE TRIGGER clarify_drafts_sources
  BEFORE INSERT OR UPDATE OF source_file_id, sent_ids, owner_line_ids, ticked_line_ids, reason_line_ids, plan_lines, basis_draft_id, prior_draft_id, refine_target_id, plan_group ON public.clarify_drafts
  FOR EACH ROW EXECUTE FUNCTION public._clarify_draft_sources();
UPDATE public.clarify_drafts d SET source_file_id = d.source_file_id WHERE d.source_file_id IS NOT NULL; -- the rows made before this column

-- 2. speaker labels ----------------------------------------------------------------------------------------------------------------------------

-- One line taken apart: {label, rest, kind, sign}, or NULL. Which of them count in a text, and whether any is removed, is decided in ONE place, _clarify_text_labels.
-- kind 'strong': every word starts with a capital letter (von, de and the like aside), or a script without capitals and at most 8 characters in one word, or an @.
--   'long': a longer start of a line in a script without capitals. 'lower': one or two words, the first in lower case. 'weak': "Q: ...", "Lunch 10:02: ...".
-- sign 'plain': nothing stands around the name. 'export': a date, or a time in brackets, stands in front as in a chat export. '' anything else (bold, a quote mark, a role, a bare time).
-- Everything else is prose and gives NULL: "I thought: ...", longer phrases, the few headings in c_head, URLs, clock times.
CREATE OR REPLACE FUNCTION public._clarify_label_core(p_line text)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  c_time constant text := '[0-9]{1,2}[:.][0-9]{2}([:.][0-9]{2})?([.,][0-9]{1,3})?([[:space:]]*[ap][.]?m[.]?)?';
  c_part constant text[] := ARRAY['von', 'van', 'der', 'den', 'de', 'da', 'do', 'dos', 'di', 'du', 'del', 'della', 'la', 'le', 'el', 'al', 'bin', 'ibn', 'of', 'from', 'the', 'and', '&'];
  -- a few common headings, so the tick list is not shown for nothing; a heading that is not here costs a tick list and no words
  c_head constant text[] := ARRAY['note', 'update', 'edit', 'reason', 'problem', 'summary', 'example', 'context', 'ps', 'todo'];
  v_l     text := p_line;
  v_norm  text; -- the line with its invisible marks as spaces
  v_exp   boolean := false;
  v_plain boolean;
  v_at    boolean := false;
  v_t     text;
  v_m     text[];
  v_label text;
  v_rest  text;
  v_words text[];
  v_n     integer;
  v_caps  boolean;
  v_weak  boolean := false;
  v_glued boolean;
BEGIN
  IF v_l IS NULL OR (strpos(v_l, ':') = 0 AND strpos(v_l, chr(65306)) = 0) THEN
    RETURN NULL;
  END IF;
  v_l := translate(v_l, chr(160) || chr(8206) || chr(8207) || chr(8234) || chr(8235) || chr(8236) || chr(65279), repeat(' ', 7)); -- each of them is a space: deleting one would glue two words together
  v_norm := ltrim(v_l, ' ' || chr(9));
  IF v_l ~ '^[[:space:][:digit:][:punct:]]' THEN -- a line that starts with a letter has no sign in front of its name: these patterns cannot match it
  v_l := regexp_replace(v_l, '^[[:space:]]*(>+[[:space:]]*)*(#{1,6}[[:space:]]+)?([*_~`]{1,3}(?=[^[:space:]*_~`]))?', '');
  -- a time or a date in front
  v_t := regexp_replace(v_l, '^(\[[^]]{0,40}[0-9][^]]{0,40}\]|\([^)]{0,40}[0-9][^)]{0,40}\)|([0-9]{1,4}[./-][0-9]{1,2}[./-][0-9]{1,4},?[[:space:]]+)?' || c_time || ')[[:space:]]*[-–—|]?[[:space:]]*([*_~`]{1,3})?', '', 'i');
  IF v_t <> v_l THEN
    v_exp := left(v_l, char_length(v_l) - char_length(v_t)) ~ '^([[(].*[0-9]{1,2}[:.][0-9]{2}|[0-9]{1,4}[./-][0-9]{1,2}[./-][0-9]{1,4})';
    v_l := btrim(v_t);
  END IF;
  -- the name in brackets, or with an @
  v_l := regexp_replace(v_l, '^[[<]([^]>:：]{1,60})[]>][[:space:]]*([:：])', '\1\2');
  v_at := v_l ~ '^@[^[:space:]]';
  v_l := regexp_replace(v_l, '^@(?=[^[:space:]])', '');
  END IF;
  IF strpos(v_l, chr(65306)) > 0 AND (strpos(v_l, ':') = 0 OR strpos(v_l, chr(65306)) < strpos(v_l, ':')) THEN
    v_l := regexp_replace(v_l, chr(65306), ': '); -- the full-width colon
  END IF;
  -- a speaker line with a time and no words: the words are on the next line
  v_m := NULL;
  IF v_l ~ '[0-9]' THEN -- a time needs a digit
  v_m := regexp_match(v_l, '^([^[:space:][:digit:][:punct:][:cntrl:]][^:0-9()]{1,38}?)[[:space:]]+[-–—]?[[:space:]]*[[(]?' || c_time || '[])]?[[:space:]]*$', 'i');
  END IF;
  IF v_m IS NOT NULL THEN
    v_label := v_m[1]; v_rest := ''; v_weak := true;
  ELSE
    -- a role in parentheses, or a time, between the name and the colon
    v_t := v_l;
    IF strpos(v_l, '(') > 0 OR strpos(v_l, '[') > 0 THEN
    v_t := regexp_replace(v_l, '^([^[:space:][:digit:][:punct:][:cntrl:]][^:()[]{0,59}?)[[:space:]]*([(][^)]{0,40}[)]|[[][^]]{0,40}[]])[*_~`]{0,3}[[:space:]]*:', '\1:');
    END IF;
    IF v_t <> v_l THEN
      v_l := v_t;
    ELSIF v_l ~ '[0-9]' THEN
      v_t := regexp_replace(v_l, '^([^[:space:][:digit:][:punct:][:cntrl:]][^:0-9]{1,59}?)[[:space:],–—-]+' || c_time || '[[:space:]]*:', '\1:', 'i');
      IF v_t <> v_l THEN
        v_l := v_t; v_weak := true;
      END IF;
    END IF;
    v_m := regexp_match(v_l, '^([^[:space:][:digit:][:punct:][:cntrl:]][^:!?;"\\\n]{0,59}):(.*)$');
    IF v_m IS NULL THEN
      RETURN NULL;
    END IF;
    v_label := v_m[1]; v_rest := v_m[2];
  END IF;
  v_glued := v_rest <> '' AND v_rest !~ '^[[:space:]*_~`]';
  IF v_glued AND v_label ~ '[[:space:]]$' THEN
    RETURN NULL; -- "so funny :D"
  END IF;
  v_label := btrim(v_label, ' *_~`' || chr(9));
  IF v_label ~ '[[:space:]]' THEN
    v_words := regexp_split_to_array(v_label, '[[:space:]]+');
    v_caps := NOT EXISTS (SELECT 1 FROM unnest(v_words) w WHERE left(w, 1) <> upper(left(w, 1)) AND NOT (lower(w) = ANY (c_part)));
  ELSE
    v_words := ARRAY[v_label];
    v_caps := left(v_label, 1) = upper(left(v_label, 1));
  END IF;
  v_n := cardinality(v_words);
  v_plain := NOT v_glued AND left(v_norm, char_length(v_label)) = v_label AND ltrim(substr(v_norm, char_length(v_label) + 1), ' ' || chr(9)) ~ '^[:：]';
  IF v_label ~ '[0-9]' AND (v_label !~ '^[^0-9]{2,30}#?[0-9]{1,3}$' OR v_n > 3 OR v_label ~* '^(at|by|until|till|from|around|about|before|after)[[:space:]]') THEN
    RETURN NULL; -- a number belongs to a label only at its end ("Speaker 2"), never as a clock time ("At 10:30")
  END IF;
  IF (strpos(v_label, '.') > 0 AND v_label ~ '[^ .]{2,}[.][^ .]{2,}') OR strpos(v_label, '@') > 0 OR strpos(v_label, '//') > 0 THEN
    RETURN NULL; -- a web or mail address
  END IF;
  IF (v_label ~ '[,/&]' AND NOT (v_caps AND v_n <= 5)) OR v_n > 8 OR char_length(v_label) > 60 THEN
    RETURN NULL;
  END IF;
  IF (v_n > 4 OR char_length(v_label) > 40 OR v_weak) AND NOT v_caps THEN
    RETURN NULL; -- a long start of a sentence is prose unless its words are written as names
  END IF;
  IF v_glued AND (v_rest !~ '^[[:alpha:]"''«“]|^[^ -~]' OR char_length(v_rest) < 2 OR v_n > 3 OR (v_n > 1 AND NOT v_caps)
                  OR v_label ~* '^(https?|ftp|mailto|tel|sms|data|file|urn|geo|javascript|magnet|doi|isbn|arxiv)$') THEN
    RETURN NULL;
  END IF;
  v_rest := btrim(CASE WHEN v_glued OR v_plain THEN v_rest ELSE regexp_replace(v_rest, '^[*_~`]{1,3}', '') END);
  IF char_length(regexp_replace(v_label, '[[:space:][:digit:][:punct:][:cntrl:]’]', '', 'g')) < 2 THEN
    RETURN ARRAY[v_label, v_rest, 'weak', CASE WHEN v_exp THEN 'export' ELSE '' END]; -- "Q: ..."
  END IF;
  IF v_weak THEN -- a time after the name: two or more capitalised words are a name, one word may be "Lunch 10:02: ..."
    RETURN ARRAY[v_label, v_rest, CASE WHEN v_n > 1 THEN 'strong' ELSE 'weak' END, CASE WHEN v_exp THEN 'export' ELSE '' END];
  END IF;
  IF v_n = 1 AND lower(v_label) = ANY (c_head) THEN
    RETURN NULL; -- a heading
  END IF;
  IF NOT v_caps AND NOT v_at AND (v_n > 2 OR v_rest = '' OR left(v_label, 1) <> lower(left(v_label, 1))) THEN
    RETURN NULL; -- prose: "I thought: ..."
  END IF;
  RETURN ARRAY[v_label, v_rest,
    CASE WHEN NOT v_caps AND NOT v_at THEN 'lower'
         WHEN lower(v_label) = upper(v_label) AND NOT v_at AND NOT v_exp AND (v_n > 1 OR char_length(v_label) > 8) THEN 'long' ELSE 'strong' END,
    CASE WHEN v_exp THEN 'export' WHEN v_plain THEN 'plain' ELSE '' END];
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_label_core(text) FROM PUBLIC, anon, authenticated;

-- Every line of a text with its label, and the ONE rule for which labels count, used by the label test, the stripping, the blocks and the speaker parser:
--   Detecting is cautious (it costs a tick list): a strong label counts by itself, a long one when it starts two or more lines, a lower-case one when the text holds two or more different
--   labels, a weak one when the text holds two or more weak lines.
--   Removing is not: 'strip' is true only for a labelled line that carries a chat export's time, when two or more do. A text _clarify_parse_speakers calls clear loses its labels too
--   (_clarify_source_make reads the parser's blocks). In any other text every word stays.
CREATE OR REPLACE FUNCTION public._clarify_text_labels(p_text text)
RETURNS TABLE (o bigint, l text, label text, rest text, kind text, sign text, counts boolean, strip boolean)
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  WITH x AS MATERIALIZED (
    SELECT y.l, y.o, y.c, CASE WHEN y.c IS NOT NULL THEN public._clarify_name_norm(y.c[1]) END AS nm FROM (
      SELECT s.l, s.o, CASE WHEN strpos(s.l, ':') > 0 OR strpos(s.l, chr(65306)) > 0 THEN public._clarify_label_core(s.l) END AS c
        FROM regexp_split_to_table(COALESCE(p_text, ''), E'\r\n|\r|\n') WITH ORDINALITY AS s(l, o) OFFSET 0) y), -- OFFSET 0: each line is taken apart once
  n AS MATERIALIZED (SELECT x.nm, x.c[3] AS kd, count(*) AS k, count(*) FILTER (WHERE x.c[4] = 'export') AS ex FROM x WHERE x.c IS NOT NULL GROUP BY 1, 2),
  t AS MATERIALIZED (SELECT COALESCE(sum(n.k) FILTER (WHERE n.kd = 'weak'), 0) AS weaks, count(DISTINCT n.nm) FILTER (WHERE n.kd IN ('strong', 'lower')) AS labels FROM n),
  m AS MATERIALIZED (SELECT n.nm, n.kd, n.k, n.ex, CASE n.kd WHEN 'strong' THEN true WHEN 'long' THEN n.k > 1 WHEN 'lower' THEN t.labels > 1 ELSE t.weaks > 1 END AS ok FROM n CROSS JOIN t),
  z AS MATERIALIZED (SELECT sum(m.ex) > 1 AS export FROM m WHERE m.ok)
  SELECT x.o, x.l, x.c[1], x.c[2], x.c[3], x.c[4], COALESCE(m.ok, false), COALESCE(m.ok AND z.export AND x.c[4] = 'export', false)
    FROM x CROSS JOIN z LEFT JOIN m ON m.nm = x.nm AND m.kd = x.c[3];
$function$;
REVOKE ALL ON FUNCTION public._clarify_text_labels(text) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public._clarify_line_label(text);

-- How many lines may start a speaker's turn: a colon in the first 60 characters, whatever stands before it. Not in a web address, a clock time or a smiley.
CREATE OR REPLACE FUNCTION public._clarify_turn_lines(p_text text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT CASE WHEN p_text ~ '[^[:space:]:：][ \t]*(\r|\n|$)' THEN count(*)::integer ELSE 0 END -- names with nothing said are no turns
    FROM regexp_split_to_table(COALESCE(p_text, ''), E'\r\n|\r|\n') s(l)
   WHERE (strpos(s.l, ':') > 0 OR strpos(s.l, chr(65306)) > 0) AND left(s.l, 62) ~ '^.{0,59}([^[:space:]0-9][:：](?!//)|[0-9][:：](?![0-9]|//)|[[:space:]][:：]([[:space:]]|$))';
$function$;
REVOKE ALL ON FUNCTION public._clarify_turn_lines(text) FROM PUBLIC, anon, authenticated;

-- The story card Publish, Edit and the thread read belong to: no later story card of the thread, and none made on this one, finished or not (one that failed or met the limit does not count).
CREATE OR REPLACE FUNCTION public._clarify_story_is_latest(p_d public.clarify_drafts)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT NOT EXISTS (SELECT 1 FROM public.clarify_drafts r
                      WHERE r.owner_id = p_d.owner_id AND r.id <> p_d.id AND r.kind = 'story' AND NOT r.waiting AND r.state NOT IN ('failed', 'capped') -- P1632 r1
                        AND NOT (r.state IN ('queued', 'running') AND CASE r.state WHEN 'running' THEN r.started_at ELSE r.updated_at END < now() - interval '5 minutes') -- P1632 r1: an abandoned run reads as failed
                        AND ((r.thread_root_id = p_d.thread_root_id AND (r.created_at, r.id) > (p_d.created_at, p_d.id)) OR r.prior_draft_id = p_d.id));
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_is_latest(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- The cited lines a page may show: a line of an edited or deleted message is gone, as in _clarify_topic_rows.
CREATE OR REPLACE FUNCTION public._clarify_cited_file_lines(p_ids jsonb, p_uid uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', left(l.text, 4000), 'at', s.created_at) ORDER BY i.o), '[]'::jsonb)
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_ids) = 'array' THEN p_ids ELSE '[]'::jsonb END) WITH ORDINALITY AS i(id, o)
    JOIN public.clarify_source_lines l ON l.id::text = i.id AND l.owner_id = p_uid
    JOIN public.clarify_sources s ON s.id = l.source_id AND s.expires_at > now()
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages dm WHERE dm.id = s.message_id AND (dm.deleted_at IS NOT NULL OR dm.edited_at > s.created_at)); -- P1632 r1
$function$;
REVOKE ALL ON FUNCTION public._clarify_cited_file_lines(jsonb, uuid) FROM PUBLIC, anon, authenticated;

-- A text holds labels: at least one counts (see _clarify_text_labels), and there are words beside the labels. Two lines that may start a speaker's turn are enough, whatever their format.
CREATE OR REPLACE FUNCTION public._clarify_has_label(p_text text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT public._clarify_turn_lines(p_text) > 1 OR COALESCE(bool_or(y.counts) AND bool_or(CASE WHEN y.counts THEN y.rest <> '' ELSE btrim(y.l) <> '' END), false) FROM public._clarify_text_labels(p_text) y; -- P1632 r1
$function$;
REVOKE ALL ON FUNCTION public._clarify_has_label(text) FROM PUBLIC, anon, authenticated;

DROP FUNCTION IF EXISTS public._clarify_strip_labels(text); -- a text with labels is left out of the owner's directions whole (_clarify_instruction, owner_messages)

-- A text whose speakers are not clear: every line that holds words is a candidate of its own, never joined to another (whose line it is, only the owner knows). P1632 r1: the whole body.
-- A label stays in the line unless 'strip'. The speaker is only for the two-speaker warning: the line's label, else the last one above it.
CREATE OR REPLACE FUNCTION public._clarify_label_blocks(p_text text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_row record;
  v_sp  text;
  v_out jsonb[] := '{}';
  v_brk integer := CASE WHEN strpos(p_text, E'\r\n') > 0 THEN 2 ELSE 1 END; -- the length of a line break in this text
  v_pos integer := 0;
BEGIN
  FOR v_row IN SELECT y.l, y.label, btrim(CASE WHEN y.strip THEN y.rest ELSE y.l END) AS words FROM public._clarify_text_labels(p_text) y ORDER BY y.o LOOP
    v_pos := v_pos + char_length(v_row.l); -- where this line ends in the text
    IF v_row.label IS NOT NULL THEN
      v_sp := public._clarify_name_norm(v_row.label);
    END IF;
    IF v_row.words <> '' THEN
      v_out := array_append(v_out, jsonb_build_object('speaker', v_sp, 'text', v_row.words, 'end', v_pos));
    END IF;
    v_pos := v_pos + v_brk;
  END LOOP;
  RETURN to_jsonb(v_out);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_label_blocks(text) FROM PUBLIC, anon, authenticated;

-- The same rules as before, and: any line that looks like some other kind of label makes the text not clear. Time grows with the length of the text, not with its square.
CREATE OR REPLACE FUNCTION public._clarify_parse_speakers(p_text text, p_owner_name text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  -- a letter is anything that is not a space, digit, punctuation or control character: [[:alpha:]] depends on the database locale (under the C locale a non-Latin name would not match), this does not
  c_name constant text := '^([^[:space:][:digit:][:punct:][:cntrl:]][^[:digit:][:cntrl:]:@!?,;()"/\\]{0,38}[^[:space:][:digit:][:cntrl:]:@!?,;()"/\\-])$'; -- P1632 r1: the name alone, the label rule found it and its colon
  v_row     record; -- P1632 r1
  v_line    text;
  v_name    text;
  v_sps     text[] := '{}'; -- P1632 r1
  v_txs     text[] := '{}'; -- P1632 r1
  v_ends    integer[] := '{}'; -- P1632 r1
  v_end     integer := 0; -- P1632 r1
  v_brk     integer := CASE WHEN strpos(p_text, E'\r\n') > 0 THEN 2 ELSE 1 END; -- P1632 r1: the length of a line break in this text
  v_pos     integer := -(CASE WHEN strpos(p_text, E'\r\n') > 0 THEN 2 ELSE 1 END); -- P1632 r1
  v_blocks  jsonb;
  v_cur_sp  text := NULL;
  v_cur_tx  text := '';
  v_seen    boolean := false;
  v_any     boolean := false;
  v_clear   boolean := true;
  v_speakers text[];
  v_least   bigint; -- P1632 r1
  v_owner   text := public._clarify_name_norm(p_owner_name);
  v_first   text;
  v_hits    text[];
BEGIN
  FOR v_row IN SELECT y.l, y.counts, y.kind, y.sign, y.label, y.rest FROM public._clarify_text_labels(p_text) y ORDER BY y.o LOOP -- P1632 r1
    v_line := v_row.l; -- P1632 r1
    v_pos := v_pos + char_length(v_line) + v_brk; -- P1632 r1: where this line ends in the text
    v_name := NULL;
    IF v_row.counts THEN -- P1632 r1: the same rule as _clarify_has_label
      IF v_row.sign = 'plain' AND v_row.label ~ c_name THEN -- P1632 r1
        v_name := v_row.label; -- P1632 r1
        -- a name: 2+ letters, at most 4 words, not a "Speaker 1" label (digits cannot match the class, so "Speaker 1" fails on its own; a bare "Speaker" is refused here)
        IF v_row.kind = 'weak' OR (v_name ~ '[[:space:]]' AND array_length(regexp_split_to_array(v_name, '[[:space:]]+'), 1) > 4) -- P1632 r1: a label of fewer than two letters is always 'weak'
           OR public._clarify_name_norm(v_name) = 'speaker' THEN
          v_name := NULL;
        END IF;
      END IF;
      IF v_name IS NULL THEN -- P1632 r1: some other kind of label: whose words follow is not settled, so the owner ticks
        v_any := true; -- P1632 r1
        v_clear := false; -- P1632 r1
      END IF; -- P1632 r1
    ELSIF v_row.label IS NOT NULL OR ((strpos(v_line, ':') > 0 OR strpos(v_line, chr(65306)) > 0) -- P1632 r1: a line that may be another speaker, even one that does not count by itself ("Q: ...", "The interviewer: ..."), is never put under the speaker above it
          AND v_line ~ '^.{0,59}((?<![0-9])[:：](?!//)|[:：](?!//|[0-9]))') THEN -- P1632 r1: any colon in the first 60 characters, with or without a space after it; not "://", not between two digits
      v_clear := false; -- P1632 r1
    END IF; -- P1632 r1
    IF v_name IS NOT NULL THEN
      v_any := true;
      IF v_cur_sp IS NOT NULL THEN
        v_sps := array_append(v_sps, v_cur_sp); v_txs := array_append(v_txs, btrim(v_cur_tx)); v_ends := array_append(v_ends, v_end); -- P1632 r1
      END IF;
      v_cur_sp := v_name;
      v_cur_tx := v_row.rest; -- P1632 r1
      v_seen := true;
    ELSIF btrim(v_line) = '' THEN
      IF v_cur_sp IS NOT NULL THEN
        v_sps := array_append(v_sps, v_cur_sp); v_txs := array_append(v_txs, btrim(v_cur_tx)); v_ends := array_append(v_ends, v_end); -- P1632 r1
        v_cur_sp := NULL;
        v_cur_tx := '';
      END IF;
    ELSE
      IF v_cur_sp IS NOT NULL THEN
        v_cur_tx := v_cur_tx || ' ' || btrim(v_line); -- a wrapped line stays with its speaker
      ELSIF v_seen THEN
        v_clear := false; -- text after the first name that starts with no name
      END IF;
    END IF;
    IF btrim(v_line) <> '' THEN -- P1632 r1
      v_end := v_pos; -- P1632 r1: the block reaches to the end of this line
    END IF; -- P1632 r1
  END LOOP;
  IF v_cur_sp IS NOT NULL THEN
    v_sps := array_append(v_sps, v_cur_sp); v_txs := array_append(v_txs, btrim(v_cur_tx)); v_ends := array_append(v_ends, v_end); -- P1632 r1
  END IF;
  -- blocks that hold no words at all are not lines
  SELECT COALESCE(array_agg(g.s ORDER BY g.s), '{}'), min(g.c) INTO v_speakers, v_least -- P1632 r1
    FROM (SELECT public._clarify_name_norm(z.s) AS s, count(*) AS c FROM unnest(v_sps, v_txs) AS z(s, t) WHERE z.t <> '' GROUP BY 1) g; -- P1632 r1
  -- each name starts at least two lines
  IF NOT v_clear OR cardinality(v_speakers) < 2 OR v_least < 2 THEN -- P1632 r1
    RETURN jsonb_build_object('clear', false, 'any_label', v_any, 'blocks', '[]'::jsonb, 'speakers', to_jsonb(v_speakers), 'owner_label', NULL);
  END IF;
  SELECT jsonb_agg(jsonb_build_object('n', z.o, 'speaker', z.s, 'text', z.t, 'end', z.e) ORDER BY z.o) INTO v_blocks -- P1632 r1
    FROM unnest(v_sps, v_txs, v_ends) WITH ORDINALITY AS z(s, t, e, o) WHERE z.t <> ''; -- P1632 r1
  -- the owner: full name, or first name when no other speaker's first word is the same
  v_first := split_part(v_owner, ' ', 1);
  v_hits := ARRAY(SELECT s FROM unnest(v_speakers) s
                   WHERE (char_length(regexp_replace(v_owner, '[[:space:][:digit:][:punct:][:cntrl:]’]', '', 'g')) >= 2 AND s = v_owner)
                      OR (char_length(v_first) >= 2 AND s = v_first
                          AND NOT EXISTS (SELECT 1 FROM unnest(v_speakers) o WHERE o <> s AND split_part(o, ' ', 1) = v_first)));
  RETURN jsonb_build_object('clear', true, 'any_label', true, 'blocks', v_blocks, 'speakers', to_jsonb(v_speakers),
                            'owner_label', CASE WHEN cardinality(v_hits) = 1 THEN v_hits[1] END);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_parse_speakers(text, text) FROM PUBLIC, anon, authenticated;

-- The whole text of the owner's newest message, for the 500 characters a run gets as the instruction: a pasted conversation is judged whole, not by its first 500 characters.
CREATE OR REPLACE FUNCTION public._clarify_instruction(p_d public.clarify_drafts)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  -- an answer follows its posted message: gone when that is deleted, the new text when it was edited. A text with two lines that may start a speaker's turn never directs the model
  RETURN (SELECT left(x.t, 500) FROM (SELECT CASE WHEN p_d.reply_text IS NULL THEN p_d.instruction
                                                  ELSE COALESCE(public._clarify_reply_words(p_d), (SELECT m.body FROM public.chat_messages m WHERE m.id = p_d.reply_message_id AND m.author_id = p_d.owner_id AND m.deleted_at IS NULL)) END AS t) x
           WHERE p_d.instruction IS NOT NULL AND public._clarify_turn_lines(x.t) < 2);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_instruction(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- 3. the owner's lines -------------------------------------------------------------------------------------------------------------------------

-- The words the owner typed in a draft's message, as they stand now: nothing when the posted message was deleted, the new wording when it was edited (and then only if it holds no labels).
CREATE OR REPLACE FUNCTION public._clarify_reply_words(p_d public.clarify_drafts)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_m public.chat_messages;
BEGIN
  IF p_d.reply_message_id IS NULL OR (p_d.reply_text IS NULL AND NOT EXISTS ( -- a pasted reply holds no words of its own until it is edited
       SELECT 1 FROM public.clarify_sources s JOIN public.chat_messages m ON m.id = s.message_id WHERE s.message_id = p_d.reply_message_id AND s.owner_id = p_d.owner_id AND m.edited_at > s.created_at)) THEN
    RETURN p_d.reply_text;
  END IF;
  SELECT m.* INTO v_m FROM public.chat_messages m WHERE m.id = p_d.reply_message_id AND m.author_id = p_d.owner_id AND m.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_m.edited_at IS NULL AND btrim(v_m.body) IS NOT DISTINCT FROM btrim(left(p_d.reply_text, 4000)) THEN -- an edit drops the part the message never showed
    RETURN p_d.reply_text;
  END IF;
  RETURN CASE WHEN NOT public._clarify_has_label(v_m.body) AND public._clarify_turn_lines(v_m.body) = 0 THEN NULLIF(btrim(v_m.body), '') END;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_reply_words(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_split_rows(p_rows jsonb, p_owner uuid, p_root uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_el  jsonb;
  v_m   public.chat_messages;
  v_src uuid;
  v_out jsonb := '[]'::jsonb;
BEGIN
  FOR v_el IN SELECT e FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS x(e, o) ORDER BY o LOOP
    v_src := NULL;
    IF strpos(v_el ->> 'text', ':') > 0 OR strpos(v_el ->> 'text', chr(65306)) > 0 OR char_length(v_el ->> 'text') > 3900 THEN -- P1632 r1: the full-width colon, and a text whose label may come after the 4,000 shown here
      SELECT m.* INTO v_m FROM public.chat_messages m WHERE m.id = (v_el ->> 'id')::uuid;
      IF FOUND THEN
        v_src := public._clarify_paste_source(v_m, p_owner, p_root);
      END IF;
    END IF;
    IF v_src IS NULL THEN
      v_out := v_out || jsonb_build_array(v_el);
    ELSE
      v_out := v_out || COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n) FROM public.clarify_source_lines l WHERE l.source_id = v_src), '[]'::jsonb);
    END IF;
  END LOOP;
  RETURN v_out;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_split_rows(jsonb, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- A message that may direct the model: it does not hold two lines that may start a speaker's turn, judged on its full text, and is not the posted start of a longer pasted one.
CREATE OR REPLACE FUNCTION public._clarify_may_direct(x public.chat_messages, p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT public._clarify_turn_lines(COALESCE(public._clarify_full_text(x, p_owner), x.body)) < 2 -- one line with a colon ("Shorter: drop this") is a direction
     AND NOT (char_length(x.body) > 3900 AND EXISTS (SELECT 1 FROM public.clarify_sources ps WHERE ps.message_id = x.id AND ps.owner_id = p_owner AND ps.chars_total > 4000
                      AND (x.edited_at IS NULL OR x.edited_at <= ps.created_at))); -- an edit replaced that text
$function$;
REVOKE ALL ON FUNCTION public._clarify_may_direct(public.chat_messages, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_owner_line_ok(x public.chat_messages, p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT x.kind = 'message' AND x.author_id = p_owner AND x.deleted_at IS NULL AND x.forwarded_from_message_id IS NULL AND x.attachment_id IS NULL
     AND x.context_conversation_id IS NULL AND x.system_kind IS NULL AND x.is_transcription = false
     AND public._clarify_row_text(x) IS NOT NULL AND public._clarify_may_direct(x, p_owner) AND NOT public._clarify_has_label(public._clarify_full_text(x, p_owner)); -- P1632 r1: a pasted conversation is never one line of the owner's: its split lines are
$function$;
REVOKE ALL ON FUNCTION public._clarify_owner_line_ok(public.chat_messages, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_reason_rows(p_ids uuid[], p_owner uuid, p_root uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE(array_agg(q.id ORDER BY q.o), '{}') FROM (
    SELECT u.id, min(u.o) AS o FROM unnest(COALESCE(p_ids, '{}')) WITH ORDINALITY AS u(id, o)
     WHERE EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = u.id AND public._clarify_owner_line_ok(m, p_owner))
        OR EXISTS (SELECT 1 FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
                    WHERE l.id = u.id AND s.owner_id = p_owner AND s.thread_root_id = p_root AND s.expires_at > now())
     GROUP BY u.id
     ORDER BY EXISTS (SELECT 1 FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id -- P1632 r1: the eight are filled with lines that may be the owner's first; the owner still ticks
                       WHERE l.id = u.id AND s.owner_label IS NOT NULL AND l.speaker IS DISTINCT FROM public._clarify_name_norm(s.owner_label)), min(u.o) LIMIT 8) q; -- P1632 r1
$function$;
REVOKE ALL ON FUNCTION public._clarify_reason_rows(uuid[], uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_line_text(p_id text, p_owner uuid, p_d public.clarify_drafts)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id  uuid;
  v_txt text;
BEGIN
  IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR p_d.owner_id IS DISTINCT FROM p_owner THEN
    RETURN NULL;
  END IF;
  v_id := p_id::uuid;
  SELECT left(public._clarify_full_text(m, p_owner), 10000) INTO v_txt FROM public.chat_messages m WHERE m.id = v_id AND public._clarify_owner_line_ok(m, p_owner);
  IF v_txt IS NOT NULL THEN
    RETURN CASE WHEN NOT public._clarify_has_label(v_txt) THEN v_txt END; -- a label past the posted 4,000 characters makes it a pasted conversation too
  END IF;
  SELECT l.text INTO v_txt
    FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id
   WHERE l.id = v_id AND l.owner_id = p_owner AND s.owner_id = p_owner AND s.expires_at > now() AND s.thread_root_id = p_d.thread_root_id
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages dm WHERE dm.id = s.message_id AND (dm.deleted_at IS NOT NULL OR dm.edited_at > s.created_at)) -- P1632 r1: an edited message's old lines are not used
     AND v_id = ANY (COALESCE((WITH -- P1632 r1: only a tick proves a line of a file or paste is the owner's
 RECURSIVE ch AS (
                                      SELECT d.id, d.prior_draft_id, d.ticked_line_ids, 0 AS hop FROM public.clarify_drafts d WHERE d.id = p_d.id AND d.owner_id = p_owner
                                      UNION ALL
                                      SELECT d.id, d.prior_draft_id, d.ticked_line_ids, ch.hop + 1 FROM public.clarify_drafts d JOIN ch ON d.id = ch.prior_draft_id
                                       WHERE d.owner_id = p_owner AND ch.hop < 20)
                                    SELECT array_agg(t) FROM ch, unnest(ch.ticked_line_ids) t), '{}'));
  RETURN v_txt;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_line_text(text, uuid, public.clarify_drafts) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_offer_second(p_first uuid, p_published boolean, p_story_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d     public.clarify_drafts;
  v_w     public.clarify_drafts;
  v_b     public.clarify_drafts;
  v_vis   text;
  v_link  uuid;
  v_new   uuid;
  v_state text;
  v_kind  text;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_first FOR UPDATE;
  IF NOT FOUND OR v_d.offer_state = 'offered' OR v_d.waiting THEN
    RETURN NULL;
  END IF;
  IF v_d.kind = 'point' THEN
    IF v_d.story_plan = 'none' OR (NOT p_published AND v_d.story_plan = 'ask') THEN
      RETURN NULL; -- nothing was found in the material to offer
    END IF;
    IF EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.basis_draft_id = v_d.id AND e.kind = 'story') THEN
      UPDATE public.clarify_drafts d SET offer_state = 'offered' WHERE d.id = v_d.id;
      RETURN NULL;
    END IF;
    IF p_published THEN
      SELECT p.visibility::text INTO v_vis FROM public.points p WHERE p.id = v_d.point_id;
      v_link := CASE WHEN v_vis IS NOT NULL THEN v_d.point_id END;
    END IF;
    v_state := CASE v_d.story_plan WHEN 'ready' THEN 'queued' WHEN 'tick' THEN 'ticks' ELSE 'ask' END;
    v_kind := CASE v_d.story_plan WHEN 'ready' THEN 'story' WHEN 'tick' THEN 'ticks' ELSE 'reason' END;
    v_new := public._clarify_story_draft_new(v_d, v_state, v_d.plan_lines, v_link, COALESCE(v_vis, 'private'), v_vis IS NOT NULL, CASE WHEN v_state = 'queued' THEN NULL ELSE v_kind END, NULL);
    IF v_state = 'ticks' THEN -- P1632 r1: the owner's own typed reasons go with the lines they will tick
      UPDATE public.clarify_drafts d SET owner_line_ids = ARRAY(SELECT u FROM unnest(v_d.reason_line_ids) WITH ORDINALITY AS q(u, o) -- P1632 r1
                                                                 WHERE NOT (u = ANY (v_d.plan_lines)) AND public._clarify_line_text(u::text, v_d.owner_id, v_d) IS NOT NULL ORDER BY o) WHERE d.id = v_new; -- P1632 r1
    END IF; -- P1632 r1
    SELECT n.state INTO v_state FROM public.clarify_drafts n WHERE n.id = v_new;
    -- once for the whole chain of refined cards
    UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = v_kind
     WHERE d.owner_id = v_d.owner_id AND d.thread_root_id = v_d.thread_root_id AND d.kind = 'point'
       AND (d.id IN (v_d.id, v_d.plan_group) OR d.plan_group IN (v_d.id, v_d.plan_group));
    RETURN jsonb_build_object('kind', v_kind, 'draft_id', v_new, 'state', v_state);
  END IF;
  -- first half a story
  SELECT w.* INTO v_w FROM public.clarify_drafts w
   WHERE w.thread_root_id = v_d.thread_root_id AND w.owner_id = v_d.owner_id AND w.kind = 'point' AND w.waiting ORDER BY w.created_at DESC, w.id DESC LIMIT 1;
  IF FOUND THEN
    IF p_published THEN
      SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story_id;
    END IF;
    UPDATE public.clarify_drafts d
       SET waiting = false, created_at = clock_timestamp(), updated_at = now(), offer_state = 'offered', offer_kind = 'point',
           link_story_id = CASE WHEN v_vis IS NOT NULL THEN p_story_id END, visibility = COALESCE(v_vis, 'private'), visibility_locked = v_vis IS NOT NULL
     WHERE d.id = v_w.id;
    UPDATE public.clarify_topic_sets t SET press_created_at = (SELECT d.created_at FROM public.clarify_drafts d WHERE d.id = v_w.id) WHERE t.press_id = v_w.id AND t.owner_id = v_d.owner_id; -- P1632 r1: the topic list moves with its press, or it is taken for an older press and hidden
    UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = 'point' WHERE d.id = v_d.id;
    RETURN jsonb_build_object('kind', 'point', 'draft_id', v_w.id, 'state', v_w.state);
  END IF;
  -- no waiting point: a story that came first because the press found no claim asks what the owner took from it
  IF p_published THEN
    SELECT b.* INTO v_b FROM public.clarify_drafts b WHERE b.id = v_d.basis_draft_id;
    IF (FOUND AND v_b.state = 'refused') OR (NOT FOUND AND v_d.owes_takeaway) THEN -- P1632 r1: the refused press may have been deleted since
      SELECT s.visibility::text INTO v_vis FROM public.stories s WHERE s.id = p_story_id;
      INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, basis_draft_id,
                                         link_story_id, visibility, visibility_locked, offer_kind, created_at)
      VALUES (v_d.owner_id, v_d.mirror_conversation_id, v_d.thread_root_id, v_d.source_conversation_id, v_d.source_message_id, 'point', 'ask', v_d.id,
              CASE WHEN v_vis IS NOT NULL THEN p_story_id END, COALESCE(v_vis, 'private'), v_vis IS NOT NULL, 'takeaway', clock_timestamp())
      RETURNING id INTO v_new;
      UPDATE public.clarify_drafts d SET offer_state = 'offered', offer_kind = 'takeaway' WHERE d.id = v_d.id;
      RETURN jsonb_build_object('kind', 'takeaway', 'draft_id', v_new, 'state', 'ask');
    END IF;
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_offer_second(uuid, boolean, uuid) FROM PUBLIC, anon, authenticated;

-- The owner's posted answer is held by another call (an edit, a delete, an erase) now: the run waits. Else it holds the row itself, so the answer cannot change until the run has read it.
CREATE OR REPLACE FUNCTION public._clarify_reply_held(p_d public.clarify_drafts)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_d.reply_message_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.chat_messages m WHERE m.id = p_d.reply_message_id FOR SHARE SKIP LOCKED;
  RETURN NOT FOUND AND EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = p_d.reply_message_id);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_reply_held(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- Why a point run does not start on its owner's answer: the message is being edited or erased now (busy), or it holds no words of the owner's any more, and "What did you take from it?" is open again. Else null.
CREATE OR REPLACE FUNCTION public._clarify_reply_wait(p_d public.clarify_drafts)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF public._clarify_reply_held(p_d) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF p_d.kind = 'point' AND p_d.state = 'queued' AND p_d.basis_draft_id IS NOT NULL AND p_d.reply_message_id IS NOT NULL AND public._clarify_reply_words(p_d) IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'takeaway', instruction = NULL, reply_text = NULL, updated_at = now() WHERE d.id = p_d.id AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_reply_wait(public.clarify_drafts) FROM PUBLIC, anon, authenticated;

-- The ticked lines that are not from a source of this tick list: turning the list down says nothing about them. Chat messages on a list count as one source.
CREATE OR REPLACE FUNCTION public._clarify_other_ticks(p_ticked uuid[], p_list uuid[])
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT ARRAY(SELECT t.u FROM unnest(p_ticked) WITH ORDINALITY AS t(u, o) LEFT JOIN public.clarify_source_lines a ON a.id = t.u
                WHERE NOT EXISTS (SELECT 1 FROM unnest(p_list) p(u) LEFT JOIN public.clarify_source_lines b ON b.id = p.u WHERE p.u = t.u OR b.source_id IS NOT DISTINCT FROM a.source_id)
                ORDER BY t.o);
$function$;
REVOKE ALL ON FUNCTION public._clarify_other_ticks(uuid[], uuid[]) FROM PUBLIC, anon, authenticated;

-- A statement made earlier may be shown to a run again: it is from the run's own thread, or it holds no file's words, or only those of a file this run reads too.
-- Any other file's statement is not sent: it would tie the new draft to that file's 30 days.
CREATE OR REPLACE FUNCTION public._clarify_may_repeat(p_made public.clarify_drafts, p_run public.clarify_drafts, p_ids uuid[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT p_made.thread_root_id = p_run.thread_root_id
      OR NOT EXISTS (SELECT 1 FROM unnest(p_made.source_ids) q JOIN public.clarify_sources s ON s.id = q AND s.kind = 'file'
                      WHERE NOT (q = ANY (p_run.source_ids)
                                 OR EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.source_id = q AND l.id = ANY (p_ids))));
$function$;
REVOKE ALL ON FUNCTION public._clarify_may_repeat(public.clarify_drafts, public.clarify_drafts, uuid[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_story_message(p_uid uuid, p_root uuid, p_text text, p_mode text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_l      public.clarify_drafts;
  v_t      public.clarify_thread_starts;
  v_msg    public.chat_messages;
  v_conv   uuid;
  v_id     uuid;
  v_noanchor boolean := false;
  v_ps     jsonb;
  v_vis    text;
  v_reply  text := p_text;
  v_src    uuid;
  v_ticks  uuid[] := '{}';
  v_state  text := 'queued';
  v_list   boolean := false; -- P1632 r1: the question answered was a tick list
  v_other  uuid[]; -- P1632 r1
BEGIN
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = p_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  SELECT d.* INTO v_l FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_root AND d.owner_id = p_uid AND NOT d.waiting ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  SELECT r.conversation_id INTO v_conv FROM public.chat_messages r WHERE r.id = p_root AND r.deleted_at IS NULL;
  IF v_conv IS NULL THEN
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  SELECT true INTO v_noanchor FROM public.chat_messages r WHERE r.id = p_root AND r.kind = 'clarify' AND r.forwarded_from_message_id IS NULL;
  v_noanchor := COALESCE(v_noanchor, false);
  v_msg := public.send_chat_message(v_conv, left(p_text, 4000), NULL, p_root);

  -- an answer that is a pasted conversation follows the file rules (spec section 4): the named owner's lines, or a tick list. A correction follows the same rules. -- P1632 r1
  IF p_mode IN ('story_new', 'ask_reason', 'ticks', 'story') AND public._clarify_has_label(p_text) THEN -- P1632 r1
    v_src := public._clarify_source_make(p_uid, p_root, 'paste', NULL, p_text, false, NULL, v_msg.id);
    v_reply := CASE WHEN v_src IS NULL THEN p_text END; -- P1632 r1: a labelled text is never one line of the owner's; with no words in it, it is the owner's own message
  END IF;
  IF v_src IS NOT NULL THEN
    v_ticks := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = v_src ORDER BY l.n LIMIT 8);
    v_state := 'ticks';
  END IF;

  IF p_mode IN ('story_first', 'point_new') THEN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, CASE WHEN p_mode = 'point_new' THEN left(p_text, 500) END, p_text)
    RETURNING id INTO v_id;
    PERFORM public._clarify_apply_start(v_id);
  ELSIF p_mode = 'story_new' THEN
    SELECT t.* INTO v_t FROM public.clarify_thread_starts t WHERE t.root_id = p_root AND t.owner_id = p_uid;
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, link_point_id, doc_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_conv, v_msg.id, 'story', v_reply, v_t.partner_point_id, v_t.doc_id, true)
    RETURNING id INTO v_id;
    -- the partner fixes the visibility from the start; a partner that is gone leaves a private draft with the normal switch
    SELECT d.* INTO v_l FROM public.clarify_drafts d WHERE d.id = v_id;
    v_ps := public._clarify_partner_state(v_l);
    IF (v_ps ->> 'has')::boolean AND NOT (v_ps ->> 'gone')::boolean THEN
      UPDATE public.clarify_drafts d SET visibility = v_ps ->> 'vis', visibility_locked = true WHERE d.id = v_id;
    ELSE
      UPDATE public.clarify_drafts d SET visibility = 'private', visibility_locked = false WHERE d.id = v_id;
    END IF;
  ELSIF p_mode = 'ask_takeaway' THEN
    -- the answer always makes a point draft, as an instruction does today; the story it follows fixes the visibility
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, reply_text, refine_target_id,
                                       link_story_id, visibility, visibility_locked, basis_draft_id)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, left(p_text, 500), p_text, NULL,
            v_l.link_story_id, v_l.visibility, v_l.visibility_locked, v_l.basis_draft_id)
    RETURNING id INTO v_id;
    UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_root AND s.owner_id = p_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632 r1: in a file's thread the run reads the file, as clarify_message does
     WHERE d.id = v_id; -- P1632 r1
    DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id; -- the question is answered
  ELSIF p_mode = 'story' THEN
    -- a correction: a new card, and the old one reads "Earlier version"; what the earlier corrections added is kept (they are lines of the next run)
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id, prior_draft_id,
                                       owes_takeaway, -- P1632 r1
                                       owner_line_ids, ticked_line_ids, link_point_id, doc_id, visibility, visibility_locked, source_file_id, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id, v_l.id,
            v_l.owes_takeaway, -- P1632 r1
            v_l.owner_line_ids, v_l.ticked_line_ids, v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, v_l.source_file_id, true)
    RETURNING id INTO v_id;
  ELSE
    -- an answer to a question, or "none of these, here are my own words" on a tick list: a story from the owner's words alone
    v_list := v_l.state = 'ticks' OR cardinality(v_l.plan_lines) > 0; -- P1632 r1: ticking none turns the list into the question and leaves plan_lines
    v_other := public._clarify_other_ticks(v_l.ticked_line_ids, v_l.plan_lines); -- P1632 r1
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, reply_text, basis_draft_id,
                                       prior_draft_id, owner_line_ids, ticked_line_ids, source_file_id, -- P1632 r1: the tick list of a correction, answered with own words, keeps the story it corrects
                                       owes_takeaway, -- P1632 r1
                                       link_point_id, doc_id, visibility, visibility_locked, public_warning_needed)
    VALUES (p_uid, v_conv, p_root, v_l.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_l.source_message_id END, 'story', v_reply, v_l.basis_draft_id,
            CASE WHEN public._clarify_reply_words(v_l) IS NOT NULL THEN v_l.id ELSE v_l.prior_draft_id END, CASE WHEN v_list THEN ARRAY(SELECT u FROM unnest(v_l.owner_line_ids) WITH ORDINALITY AS q(u, o) WHERE u = ANY (v_other) ORDER BY o) ELSE v_l.owner_line_ids END, -- P1632 r1: "none of these": no line of any list or earlier story, but
            CASE WHEN v_list THEN v_other ELSE v_l.ticked_line_ids END, COALESCE(CASE WHEN NOT v_list AND v_src IS NULL THEN v_l.source_file_id END, (SELECT -- P1632 r1: the lines ticked in another source; a plain question keeps the file it was asked about
 p.source_file_id FROM public.clarify_drafts p WHERE p.id = v_l.prior_draft_id)), -- P1632 r1
            v_l.owes_takeaway, -- P1632 r1
            v_l.link_point_id, v_l.doc_id, v_l.visibility, v_l.visibility_locked, true)
    RETURNING id INTO v_id;
    IF public._clarify_reply_words(v_l) IS NULL THEN -- P1632 r1
      DELETE FROM public.clarify_drafts d WHERE d.id = v_l.id;
    ELSE -- P1632 r1: the question holds words the owner typed: it stays in the chain, hidden
      UPDATE public.clarify_drafts d SET waiting = true, state = 'failed', error_code = 'erased' WHERE d.id = v_l.id; -- P1632 r1
    END IF; -- P1632 r1
  END IF;
  IF v_src IS NOT NULL THEN
    UPDATE public.clarify_drafts d SET plan_lines = v_ticks, source_file_id = COALESCE(d.source_file_id, v_src), state = v_state, offer_kind = 'ticks' WHERE d.id = v_id; -- P1632 r1
  END IF;
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp(), reply_message_id = v_msg.id WHERE d.id = v_id; -- P1632 r1
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', p_root, 'mirror_conversation_id', v_conv,
                            'kind', CASE WHEN p_mode IN ('ask_takeaway', 'story_first', 'point_new') THEN 'point' ELSE 'story' END, 'state', v_state);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_message(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_story_begin(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_ids    uuid[];
  v_lines  jsonb := '[]'::jsonb;
  v_e      record;
  v_txt    text;
  v_prior  public.clarify_drafts;
  v_prev   text;
  v_prevat timestamptz; -- P1632 r1: when the run that wrote it began
  v_stale  boolean := false; -- P1632 r1
  v_hops  integer := 0;
  v_locked uuid[];
  v_spend  uuid;
  v_usd    numeric;
  v_corr   jsonb := '[]'::jsonb;
  v_sent   uuid[] := '{}';
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND OR v_d.kind <> 'story' THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state IN ('ticks', 'ask') THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  -- an unverified account gets no story: nothing is reserved for a story that cannot be published
  IF NOT public._clarify_verified(v_d.owner_id) THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'unverified', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- an answer or correction someone is editing or erasing now: wait -- P1632 r1
  FOR v_prior IN WITH RECURSIVE ch AS ( -- P1632 r1
                   SELECT d.id, d.prior_draft_id, 0 AS hop FROM public.clarify_drafts d WHERE d.id = p_draft -- P1632 r1
                   UNION ALL SELECT d.id, d.prior_draft_id, ch.hop + 1 FROM public.clarify_drafts d JOIN ch ON d.id = ch.prior_draft_id WHERE ch.hop < 20) -- P1632 r1
                 SELECT d.* FROM ch JOIN public.clarify_drafts d ON d.id = ch.id LOOP -- P1632 r1
    IF public._clarify_reply_held(v_prior) THEN -- P1632 r1
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1632 r1
    END IF; -- P1632 r1
  END LOOP; -- P1632 r1
  -- the owner's lines, in the order the draft keeps them; a line that is no longer the owner's own, or whose source expired, is dropped
  FOR v_e IN SELECT u.id, u.o FROM unnest(v_d.owner_line_ids) WITH ORDINALITY AS u(id, o) ORDER BY u.o LOOP
    v_txt := public._clarify_line_text(v_e.id::text, v_d.owner_id, v_d);
    IF v_txt IS NOT NULL THEN
      v_lines := v_lines || jsonb_build_object('id', v_e.id, 'text', v_txt);
      v_ids := array_append(v_ids, v_e.id);
    END IF;
  END LOOP;
  -- the earlier corrections of this story: each is one of the owner's lines with its own id (the draft that carried it), OLDEST first (the chain is walked newest to oldest, each is put in front)
  v_prior := v_d;
  WHILE v_prior.prior_draft_id IS NOT NULL AND v_hops < 20 LOOP
    SELECT p.* INTO v_prior FROM public.clarify_drafts p WHERE p.id = v_prior.prior_draft_id AND p.owner_id = v_d.owner_id;
    EXIT WHEN NOT FOUND;
    v_hops := v_hops + 1;
    IF v_prev IS NULL AND v_prior.story_text IS NOT NULL THEN -- P1632 r1
      v_prev := v_prior.story_text; -- the newest card that holds a story: a failed or asking run in between holds none
      v_prevat := v_prior.started_at; -- P1632 r1
    END IF; -- P1632 r1
    IF v_prev IS NOT NULL AND (EXISTS ( -- P1632 r1
         SELECT 1 FROM public.chat_messages m WHERE GREATEST(m.edited_at, m.deleted_at) > COALESCE(v_prevat, '-infinity'::timestamptz) -- P1632 r1
            AND (m.id = v_prior.reply_message_id OR m.id = ANY (v_prior.sent_ids) -- P1632 r1
                 OR m.id IN (SELECT s.message_id FROM public.clarify_source_lines l JOIN public.clarify_sources s ON s.id = l.source_id WHERE l.id = ANY (v_prior.sent_ids)))) -- P1632 r1
       OR (v_prior.reply_message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = v_prior.reply_message_id))) THEN -- P1632 r1
      v_stale := true; -- P1632 r1: a message or paste that story was written from was deleted or edited since: its text is not sent
    END IF; -- P1632 r1
    v_txt := public._clarify_reply_words(v_prior); -- P1632 r1: a deleted correction is not sent, an edited one as edited
    IF v_txt IS NOT NULL THEN -- P1632 r1
      v_corr := jsonb_build_array(jsonb_build_object('id', v_prior.id, 'text', left(v_txt, 10000))) || v_corr; -- P1632 r1
    END IF;
  END LOOP;
  v_lines := v_lines || v_corr;
  v_d.reply_text := public._clarify_reply_words(v_d); -- P1632 r1
  IF jsonb_array_length(v_lines) = 0 AND v_d.reply_text IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'reason', plan_lines = '{}', reply_text = NULL, updated_at = now() WHERE d.id = p_draft AND d.state = 'queued'; -- P1632 r1: no words are left: the question
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- lock the chat rows read, FOR SHARE SKIP LOCKED, as the point run does: a row an erase holds is never read
  IF cardinality(COALESCE(v_ids, '{}')) > 0 THEN
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_ids) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.chat_messages m WHERE m.id = ANY (v_ids) AND NOT (m.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
    -- a source line a concurrent erase or expiry holds is skipped by SKIP LOCKED: it must not be sent, so the run waits (busy), exactly as for a chat row
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) ORDER BY l.n FOR SHARE SKIP LOCKED) q;
    IF EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) AND NOT (l.id = ANY (v_locked))) THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
    END IF;
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  v_sent := COALESCE(v_ids, '{}');
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL, derived_refs = '{}', sent_ids = v_sent, updated_at = now()
   WHERE d.id = p_draft;
  RETURN jsonb_build_object('status', 'run', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd, 'kind', 'story',
                            'owner_lines', v_lines, 'owner_instruction', public._clarify_reply_words(v_d), 'previous_story', CASE WHEN NOT v_stale THEN v_prev END); -- P1632 r1
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_begin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_story_begin(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._clarify_story_draft_new(p_basis public.clarify_drafts, p_state text, p_lines uuid[], p_link_point uuid, p_vis text, p_locked boolean, p_offer_kind text, p_doc uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
  v_active boolean := p_state = 'queued' AND EXISTS (SELECT 1 FROM public.clarify_drafts a WHERE a.owner_id = p_basis.owner_id AND a.id <> p_basis.id AND a.state IN ('queued', 'running'));
BEGIN
  -- one run at a time per person: when another draft is being made, the story is kept as a card with Retry, so a Publish never fails because of an unrelated run
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, kind, state, basis_draft_id,
                                     owner_line_ids, plan_lines, link_point_id, doc_id, visibility, visibility_locked, offer_kind, source_file_id, public_warning_needed,
                                     owes_takeaway, -- P1632 r1
                                     error_code, created_at)
  VALUES (p_basis.owner_id, p_basis.mirror_conversation_id, p_basis.thread_root_id, p_basis.source_conversation_id, p_basis.source_message_id, 'story', CASE WHEN v_active THEN 'failed' ELSE p_state END, p_basis.id,
          CASE WHEN p_state = 'queued' THEN COALESCE(p_lines, '{}') ELSE '{}' END, CASE WHEN p_state = 'ticks' THEN COALESCE(p_lines, '{}') ELSE '{}' END,
          p_link_point, p_doc, COALESCE(p_vis, 'private'), COALESCE(p_locked, false), p_offer_kind,
          CASE WHEN p_state IN ('queued', 'ticks') AND cardinality(COALESCE(p_lines, '{}')) > 0 THEN p_basis.source_file_id END, true,
          p_basis.kind = 'point' AND p_basis.state = 'refused', -- P1632 r1
          CASE WHEN v_active THEN 'not_started' END, clock_timestamp())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_draft_new(public.clarify_drafts, text, uuid[], uuid, text, boolean, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_tick_lines(p_draft uuid, p_line_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_ticked uuid[];
  v_two    boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid AND d.kind = 'story' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'ticks' THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'not_ticks', 'state', v_d.state);
  END IF;
  v_ticked := ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(p_line_ids, '{}')) u WHERE u = ANY (v_d.plan_lines));
  IF cardinality(v_ticked) > 8 OR cardinality(v_ticked) < cardinality(ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(p_line_ids, '{}')) u)) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'bad_lines'); -- a line that is not on the list, or too many
  END IF;
  IF cardinality(v_ticked) = 0 THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'reason', ticked_line_ids = public._clarify_other_ticks(v_d.ticked_line_ids, v_d.plan_lines) /* P1632 r1 */, updated_at = now() WHERE d.id = v_d.id;
    RETURN jsonb_build_object('status', 'ask', 'draft_id', v_d.id);
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts a WHERE a.owner_id = v_uid AND a.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_two := EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (v_d.ticked_line_ids || v_ticked) AND l.speaker IS NOT NULL GROUP BY l.source_id HAVING count(DISTINCT l.speaker) > 1); -- P1632 r1: names are compared inside one source, over every tick
  UPDATE public.clarify_drafts d
     SET state = 'queued', owner_line_ids = v_d.owner_line_ids || v_ticked, offer_kind = NULL, error_code = NULL, updated_at = now(), created_at = clock_timestamp(),
         ticked_line_ids = ARRAY(SELECT u FROM unnest(v_d.ticked_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_ticked)) ORDER BY o) || v_ticked -- P1632 r1: what was ticked before stays ticked
   WHERE d.id = v_d.id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_d.id, 'two_labels', COALESCE(v_two, false));
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_tick_lines(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_tick_lines(uuid, uuid[]) TO authenticated;

DROP FUNCTION IF EXISTS public.clarify_not_you(uuid); -- the owner always ticks their own lines, so no name can pick the wrong ones

CREATE OR REPLACE FUNCTION public.clarify_story_publish(p_draft uuid, p_client_id uuid DEFAULT NULL, p_visibility text DEFAULT 'private', p_warning_ack boolean DEFAULT false, p_expected_text text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_ps     jsonb;
  v_gone   boolean;
  v_req    text;
  v_pt     public.points;
  v_doc    public.clarity_docs;
  v_card   uuid;
  v_story  uuid;
  v_linked boolean := false;
  v_code   text;
  v_added  boolean := false;
  v_msg    public.chat_messages;
  v_off    jsonb;
  v_res    jsonb;
  v_tags   text[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_visibility IS NULL OR p_visibility NOT IN ('private', 'public') THEN
    RAISE EXCEPTION 'clarify: bad visibility' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.kind <> 'story' THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_story');
  END IF;
  -- once only: the answer to a retry comes before any check that the draft's later life may have changed
  IF v_d.story_published_at IS NOT NULL AND v_d.published_story_id IS NULL THEN -- P1632 r1: it was published and the story was deleted since
    RETURN jsonb_build_object('status', 'refused', 'code', 'story_deleted'); -- P1632 r1
  END IF; -- P1632 r1
  IF v_d.story_published_at IS NOT NULL OR v_d.published_story_id IS NOT NULL THEN
    v_off := public._clarify_offer_second(v_d.id, true, v_d.published_story_id);
    RETURN jsonb_build_object('status', 'already', 'story_id', v_d.published_story_id, 'offer', v_off);
  END IF;
  IF v_d.state <> 'done' OR v_d.story_text IS NULL THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_story');
  END IF;
  IF NOT public._clarify_verified(v_uid) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'unverified');
  END IF;
  IF p_expected_text IS NOT NULL AND btrim(p_expected_text) IS DISTINCT FROM btrim(v_d.story_text) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'changed');
  END IF;
  IF NOT public._clarify_story_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  -- the partner, read again now (every id is checked at the start and again here). A doc's row is locked first: its visibility cannot change between this check and the insert
  IF v_d.doc_id IS NOT NULL THEN
    SELECT c.* INTO v_doc FROM public.clarity_docs c WHERE c.id = v_d.doc_id AND c.owner_id = v_uid FOR UPDATE;
  END IF;
  v_ps := public._clarify_partner_state(v_d);
  v_gone := COALESCE((v_ps ->> 'has')::boolean AND (v_ps ->> 'gone')::boolean, false);
  IF v_d.link_point_id IS NOT NULL AND NOT v_gone THEN -- P1632 r1: moved up, the lock comes before the answer
    -- the point's row is locked from here to the end of the transaction: its visibility cannot change between this check and the insert
    SELECT p.* INTO v_pt FROM public.points p WHERE p.id = v_d.link_point_id FOR UPDATE;
    v_gone := NOT FOUND OR NOT public._clarify_can_read_point(v_d.link_point_id, v_uid); -- P1632 r1
  END IF; -- P1632 r1
  IF v_gone THEN -- P1632 r1: nothing is published under a choice the screen no longer shows: the draft is unlinked, a locked one is private with the normal switch, and the next Publish works
    UPDATE public.clarify_drafts d SET visibility = CASE WHEN d.visibility_locked THEN 'private' ELSE d.visibility END, visibility_locked = false, link_point_id = NULL, doc_id = NULL, -- P1632 r1
           partner_lost = true, updated_at = now() WHERE d.id = v_d.id; -- P1632 r1
    RETURN jsonb_build_object('status', 'refused', 'code', 'partner_gone'); -- P1632 r1
  END IF; -- P1632 r1
  IF v_d.link_point_id IS NOT NULL THEN -- P1632 r1
    v_req := v_pt.visibility::text; -- a story with a point has the point's visibility, locked or not
  ELSE
    v_req := CASE WHEN v_d.visibility_locked THEN v_ps ->> 'vis' ELSE v_d.visibility END;
  END IF;
  IF p_visibility IS DISTINCT FROM v_req THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'visibility_changed');
  END IF;
  IF v_req = 'public' AND NOT COALESCE(p_warning_ack, false) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_warning');
  END IF;
  v_tags := public._clarify_hashtags(v_d.story_text);
  IF cardinality(v_tags) > 20 THEN -- P1632 r1: the limit clarify_story_edit has
    RAISE EXCEPTION 'clarify: bad tags' USING ERRCODE = '22023'; -- P1632 r1
  END IF; -- P1632 r1

  IF v_d.link_point_id IS NOT NULL THEN -- P1632 r1
    IF EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = v_d.link_point_id AND sp.author_id = v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'existing_story'); -- two tabs: one story per person per point
    END IF;
    IF v_pt.visibility = 'public'::public.content_visibility THEN
      INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'public'::public.content_visibility) RETURNING id INTO v_story;
      INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
      v_linked := true;
    ELSE
      -- only the card this pair's own point was published as: any other card of the point may be in a chat the owner did not choose for this story; the card row is locked too -- P1632 r1
      SELECT m.id INTO v_card FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
       WHERE s.point_id = v_pt.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
         AND s.draft_id = v_d.basis_draft_id AND s.shared_by = v_uid -- P1632 r1
         AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, v_uid), 'infinity'::timestamptz)
       ORDER BY s.created_at DESC LIMIT 1 -- P1632 r1
         FOR SHARE OF m;
      IF v_card IS NOT NULL THEN
        v_res := public.point_chat_add_story(v_pt.id, v_card, v_d.story_text, v_tags);
        v_story := (v_res ->> 'story_id')::uuid;
        IF v_story IS NULL THEN
          RAISE EXCEPTION 'clarify: story not created' USING ERRCODE = 'P0001'; -- rolls the whole Publish back
        END IF;
        v_linked := true;
      ELSE -- P1632 r1: no card of its own: a private story and the link, on the owner's point or on another person's that the owner can read
        INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', 'private'::public.content_visibility) RETURNING id INTO v_story;
        INSERT INTO public.story_points (story_id, point_id, author_id) VALUES (v_story, v_pt.id, v_uid);
        v_linked := true;
      END IF; -- P1632 r1
    END IF;
  ELSE
    INSERT INTO public.stories (author_id, content, tags, system_tags, visibility) VALUES (v_uid, v_d.story_text, v_tags, '{}', v_req::public.content_visibility) RETURNING id INTO v_story;
    IF v_d.doc_id IS NOT NULL THEN -- P1632 r1
      INSERT INTO public.doc_stories (doc_id, story_id, position)
      VALUES (v_doc.id, v_story, COALESCE((SELECT max(ds.position) + 1 FROM public.doc_stories ds WHERE ds.doc_id = v_doc.id), 0));
      v_added := true;
    ELSIF v_req = 'public' THEN
      v_msg := public.send_chat_message(v_d.mirror_conversation_id, NULL, NULL, NULL, 'story', v_story, p_client_id);
      IF v_msg.attachment_id IS DISTINCT FROM v_story OR v_msg.attachment_kind IS DISTINCT FROM 'story' THEN
        RAISE EXCEPTION 'clarify: client id already used' USING ERRCODE = '22023'; -- a replayed id names an older message: nothing is published
      END IF;
    END IF;
  END IF;
  v_code := CASE WHEN v_d.partner_lost THEN 'partner_gone' END; -- P1632 r1
  UPDATE public.clarify_drafts d
     SET published_story_id = v_story, story_published_at = now(), first_published_at = COALESCE(d.first_published_at, now()), story_tags = v_tags, updated_at = now()
   WHERE d.id = v_d.id;
  v_off := public._clarify_offer_second(v_d.id, true, v_story);
  RETURN jsonb_build_object('status', 'published', 'story_id', v_story, 'visibility', v_req, 'linked', v_linked, 'link_code', v_code, 'doc_added', v_added,
                            'message_id', v_msg.id, 'offer', v_off);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_story_publish(uuid, uuid, text, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_story_publish(uuid, uuid, text, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public._clarify_draft_story_json(p_d public.clarify_drafts, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ps     jsonb := public._clarify_partner_state(p_d);
  v_gone   boolean := COALESCE((v_ps ->> 'has')::boolean AND (v_ps ->> 'gone')::boolean, false);
  v_src    public.clarify_sources;
  v_cited  jsonb;
  v_ticks  jsonb := NULL;
  v_two    boolean := false;
BEGIN
  IF p_d.source_file_id IS NOT NULL THEN
    SELECT s.* INTO v_src FROM public.clarify_sources s WHERE s.id = p_d.source_file_id AND s.owner_id = p_uid AND s.expires_at > now();
  END IF;
  IF p_d.kind = 'story' AND p_d.state = 'done' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'text', c.t) ORDER BY c.o), '[]'::jsonb) INTO v_cited
      FROM (SELECT x.id, x.o, CASE WHEN x.id = 'instruction' THEN public._clarify_reply_words(p_d) -- P1632 r1: the typed answer
                                   ELSE COALESCE(public._clarify_line_text(x.id, p_uid, p_d), -- P1632 r1: or an earlier correction
                                                 (SELECT public._clarify_reply_words(e) FROM public.clarify_drafts e WHERE e.id::text = x.id AND e.owner_id = p_uid AND e.thread_root_id = p_d.thread_root_id AND e.kind = 'story')) END AS t -- P1632 r1
              FROM unnest(p_d.cited_line_ids) WITH ORDINALITY AS x(id, o)) c WHERE c.t IS NOT NULL; -- P1632 r1
  END IF;
  IF p_d.state = 'ticks' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n), '[]'::jsonb) INTO v_ticks
      FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.plan_lines) AND l.owner_id = p_uid;
    IF v_ticks = '[]'::jsonb THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'text', left(public._clarify_row_text(m), 4000)) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_ticks
        FROM public.chat_messages m WHERE m.id = ANY (p_d.plan_lines) AND public._clarify_owner_line_ok(m, p_uid);
    END IF;
  END IF;
  IF cardinality(p_d.ticked_line_ids) > 0 THEN
    v_two := EXISTS (SELECT 1 FROM public.clarify_source_lines l WHERE l.id = ANY (p_d.ticked_line_ids) AND l.speaker IS NOT NULL GROUP BY l.source_id HAVING count(DISTINCT l.speaker) > 1); -- P1632 r1: inside one source
  END IF;
  RETURN jsonb_build_object(
    'kind', p_d.kind, 'story_text', p_d.story_text, 'story_tags', to_jsonb(p_d.story_tags), 'reply_text', public._clarify_reply_words(p_d), -- P1632 r1
    'link_point_id', p_d.link_point_id, 'link_story_id', p_d.link_story_id, 'doc_id', p_d.doc_id,
    'published_story_id', p_d.published_story_id, 'story_published', p_d.story_published_at IS NOT NULL,
    'partner_gone', v_gone OR p_d.partner_lost, 'visibility_locked', p_d.visibility_locked AND NOT v_gone,
    'visibility', CASE WHEN p_d.visibility_locked AND v_gone THEN 'private'
                       -- P1632 r1: what clarify_story_publish will require now. A point needs none of this: its partner is a story, and a story's visibility never changes
                       WHEN p_d.kind = 'story' AND p_d.story_published_at IS NULL AND (p_d.visibility_locked OR p_d.link_point_id IS NOT NULL) THEN COALESCE(v_ps ->> 'vis', p_d.visibility) -- P1632 r1
                       ELSE p_d.visibility END,
    'story_plan', p_d.story_plan, 'offer_state', p_d.offer_state, 'offer_kind', p_d.offer_kind,
    'is_latest_story', CASE WHEN p_d.kind = 'story' THEN public._clarify_story_is_latest(p_d) END,
    'cited_lines', v_cited, 'tick_lines', v_ticks, 'ticked_line_ids', to_jsonb(p_d.ticked_line_ids), 'two_labels', v_two,
    'source', CASE WHEN v_src.id IS NOT NULL THEN jsonb_build_object('id', v_src.id, 'kind', v_src.kind, 'name', v_src.name, 'mode', v_src.mode, 'cut', v_src.cut,
                                                                     'chars_kept', v_src.chars_kept, 'chars_total', v_src.chars_total) END);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_draft_story_json(public.clarify_drafts, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_source_expire()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
SET lock_timeout TO '500ms' -- P1632 r1: below deadlock_timeout (1 s), so in any lock cycle it is this job that gives up, never a person's call
AS $function$
DECLARE
  v_ids    uuid[];
  v_roots  uuid[];
  v_points uuid[];
  v_own    uuid; -- P1632 r1
  v_lines  uuid[]; -- P1632 r1
  v_all    uuid[] := ARRAY(SELECT s.id FROM public.clarify_sources s WHERE s.expires_at < now() ORDER BY s.id); -- P1632 r1: the sources of this run, read once
  v_n      integer := 0; -- P1632 r1
BEGIN
  -- P1632 r1: one owner at a time, each in its own block: an owner whose lock or rows are busy is skipped until the next hour and the others still expire.
  -- The order of locks: the owner's lock, topic sets, lines, drafts, sources (_clarify_more_begin takes its set, then lines).
  FOR v_own IN SELECT DISTINCT s.owner_id FROM public.clarify_sources s WHERE s.id = ANY (v_all) ORDER BY 1 LOOP -- P1632 r1
  BEGIN -- P1632 r1
  CONTINUE WHEN NOT pg_try_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_own::text, 0)); -- P1632 r1
  v_ids := ARRAY(SELECT s.id FROM public.clarify_sources s WHERE s.id = ANY (v_all) AND s.owner_id = v_own); -- P1632 r1
  v_lines := ARRAY(SELECT l.id FROM public.clarify_source_lines l WHERE l.source_id = ANY (v_ids)); -- P1632 r1
  PERFORM t.id FROM public.clarify_topic_sets t WHERE t.owner_id = v_own AND (t.source_id = ANY (v_ids) OR t.read_ids && v_lines) ORDER BY t.id FOR UPDATE; -- P1632 r1
  PERFORM l.id FROM public.clarify_source_lines l WHERE l.source_id = ANY (v_ids) ORDER BY l.source_id, l.n FOR UPDATE; -- P1632 r1
  PERFORM d.id FROM public.clarify_drafts d WHERE d.owner_id = v_own AND d.source_ids && v_ids ORDER BY d.id FOR UPDATE; -- P1632 r1
  SELECT COALESCE(array_agg(q.id), '{}'), COALESCE(array_agg(q.thread_root_id) FILTER (WHERE q.kind = 'file'), '{}') INTO v_ids, v_roots FROM (
    SELECT s.id, s.thread_root_id, s.kind FROM public.clarify_sources s WHERE s.id = ANY (v_ids) ORDER BY s.id FOR UPDATE) q; -- P1632 r1
  DELETE FROM public.clarify_topic_sets t WHERE t.owner_id = v_own AND (t.source_id = ANY (v_ids) OR t.read_ids && v_lines); -- P1632 r1: a set that read two sources goes with either
  -- an answer to "What did you take from it?" that has not run yet holds only the owner's own words: it runs on them alone (as _clarify_begin_file does when the run comes first) -- P1632 r1
  UPDATE public.clarify_drafts d SET source_file_id = NULL, source_ids = ARRAY(SELECT u FROM unnest(d.source_ids) u WHERE NOT (u = ANY (v_ids))) -- P1632 r1
   WHERE d.owner_id = v_own AND d.source_file_id = ANY (v_ids) AND d.kind = 'point' AND d.state = 'queued' AND d.reply_message_id IS NOT NULL AND d.basis_draft_id IS NOT NULL -- P1632 r1
     AND NOT EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = ANY (v_ids) AND s.message_id = d.reply_message_id); -- P1632 r1
  -- an unpublished draft goes: a story draft not yet published, a point draft whose point was never posted or made public. Its private point goes too, as an erase deletes it (the point
  -- holds the file's words); a point a story of the owner's is linked to stays, and so does any point with a live card or a public one (those drafts are not doomed).
  SELECT COALESCE(array_agg(d.point_id) FILTER (WHERE d.point_id IS NOT NULL), '{}') INTO v_points FROM public.clarify_drafts d
   WHERE d.owner_id = v_own AND d.source_ids && v_ids AND d.story_published_at IS NULL AND d.first_published_at IS NULL -- P1632 r1
     AND (d.point_id IS NULL OR (NOT public._point_has_live_share(d.point_id)
                                 AND NOT EXISTS (SELECT 1 FROM public.points p WHERE p.id = d.point_id AND p.visibility = 'public'::public.content_visibility)));
  DELETE FROM public.clarify_drafts d
   WHERE d.owner_id = v_own AND d.source_ids && v_ids AND d.story_published_at IS NULL AND d.first_published_at IS NULL -- P1632 r1
     AND (d.point_id IS NULL OR d.point_id = ANY (v_points));
  DELETE FROM public.points p
   WHERE p.id = ANY (v_points) AND p.visibility = 'private'::public.content_visibility AND NOT public._point_has_live_share(p.id)
     AND NOT EXISTS (SELECT 1 FROM public.story_points sp WHERE sp.point_id = p.id);
  -- what stays (a draft behind a published point or story) loses only what the expired source gave it: those lines, the model's suggestions, and typed words that are that paste -- P1632 r1
  UPDATE public.clarify_drafts d
     SET plan_lines = ARRAY(SELECT u FROM unnest(d.plan_lines) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         reason_line_ids = ARRAY(SELECT u FROM unnest(d.reason_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         ticked_line_ids = ARRAY(SELECT u FROM unnest(d.ticked_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         owner_line_ids = ARRAY(SELECT u FROM unnest(d.owner_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         cited_line_ids = ARRAY(SELECT u FROM unnest(d.cited_line_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines::text[])) ORDER BY o), -- P1632 r1
         suggestions = NULL,
         cited = CASE WHEN jsonb_typeof(d.cited) = 'object' AND NOT EXISTS (SELECT 1 FROM jsonb_each(d.cited) k, LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(k.value) = 'array' THEN k.value ELSE '[]'::jsonb END) e -- P1632 r1
                             WHERE NOT ((e #>> '{}') = ANY (v_lines::text[]))) THEN NULL -- P1632 r1: nothing it cites is left
                      WHEN EXISTS (SELECT 1 FROM unnest(v_lines) z WHERE strpos(d.cited::text, z::text) > 0) THEN -- P1632 r1: {a: [ids], b: [ids]} without the expired ids
                   (SELECT jsonb_object_agg(k.key, CASE WHEN jsonb_typeof(k.value) = 'array' THEN COALESCE((SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements(k.value) WITH ORDINALITY AS q(e, o) -- P1632 r1
                             WHERE NOT ((e #>> '{}') = ANY (v_lines::text[]))), '[]'::jsonb) ELSE k.value END) FROM jsonb_each(d.cited) k) ELSE d.cited END, -- P1632 r1
         reply_text = CASE WHEN EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.id = ANY (v_ids) AND s.message_id IN (d.reply_message_id, d.source_message_id)) THEN NULL ELSE d.reply_text END, -- P1632 r1
         source_file_id = CASE WHEN d.source_file_id = ANY (v_ids) THEN NULL ELSE d.source_file_id END, -- P1632 r1
         sent_ids = ARRAY(SELECT u FROM unnest(d.sent_ids) WITH ORDINALITY AS q(u, o) WHERE NOT (u = ANY (v_lines)) ORDER BY o), -- P1632 r1
         source_ids = ARRAY(SELECT u FROM unnest(d.source_ids) u WHERE NOT (u = ANY (v_ids))), updated_at = now() -- P1632 r1
   WHERE d.owner_id = v_own AND d.source_ids && v_ids; -- P1632 r1
  UPDATE public.chat_messages m
     SET forward_snapshot = (COALESCE(m.forward_snapshot, '{}'::jsonb) - 'file_name') || jsonb_build_object('file_expired', true)
   WHERE m.id = ANY (v_roots) AND m.kind = 'clarify';
  DELETE FROM public.clarify_sources s WHERE s.id = ANY (v_ids);
  v_n := v_n + cardinality(v_ids); -- P1632 r1
  EXCEPTION WHEN lock_not_available OR deadlock_detected THEN -- P1632 r1: this owner's rows are in use: nothing of it changed, the next hour tries again
    RAISE WARNING 'clarify source expiry: an owner was busy (%)', SQLSTATE; -- P1632 r1
  END; -- P1632 r1
  END LOOP; -- P1632 r1
  RETURN v_n; -- P1632 r1
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_source_expire() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_source_expire() TO service_role;

CREATE OR REPLACE FUNCTION public.clarify_message(p_thread_root uuid, p_text text, p_target uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_last  public.clarify_drafts;
  v_text  text := NULLIF(btrim(COALESCE(p_text, '')), '');
  v_msg   public.chat_messages;
  v_id    uuid;
  v_noanchor boolean := false; -- P1722: a Mirror New point made from nothing: its root copies no message, so the owner's own reply is the source
  v_mode  text; -- P1632
  v_prev  public.clarify_drafts; -- P1632: the card this message changes
  v_first boolean; -- P1632 r1: the thread has no draft yet
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_text IS NULL OR char_length(v_text) > 10000 THEN -- P1632: the thread's own limit is checked below, once the thread is known to be the caller's
    RAISE EXCEPTION 'clarify: bad message' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  IF p_target IS NOT NULL AND NOT EXISTS ( -- P1631 r5: the card a Mention in chat names: the caller's own, in this thread, made
    SELECT 1 FROM public.clarify_drafts d WHERE d.id = p_target AND d.owner_id = v_uid AND d.thread_root_id = p_thread_root AND d.state = 'done' AND d.point_id IS NOT NULL) THEN -- P1631 r5
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501'; -- P1631 r5
  END IF; -- P1631 r5
  v_mode := CASE WHEN p_target IS NOT NULL THEN 'point' ELSE public._clarify_thread_mode(p_thread_root, v_uid) END; -- P1632: a message aimed at a point card changes that card
  IF char_length(v_text) > (CASE WHEN v_mode = 'point' THEN 500 ELSE 10000 END) THEN -- P1632
    RAISE EXCEPTION 'clarify: bad message' USING ERRCODE = '22023'; -- P1632
  END IF; -- P1632
  IF v_mode <> 'point' THEN -- P1632
    RETURN public._clarify_story_message(v_uid, p_thread_root, v_text, v_mode); -- P1632
  END IF; -- P1632
  -- P1722: a Mirror New point made from nothing: a 'chat'-scope thread whose root is a Clarify row in the owner's Mirror that copies no message
  SELECT true INTO v_noanchor FROM public.chat_messages r JOIN public.clarify_threads t ON t.root_id = r.id AND t.owner_id = v_uid AND t.scope = 'chat'
    JOIN public.chat_conversations c ON c.id = r.conversation_id AND c.kind = 'mirror' AND c.owner_id = v_uid
   WHERE r.id = p_thread_root AND r.deleted_at IS NULL AND r.kind = 'clarify' AND r.forwarded_from_message_id IS NULL;
  v_noanchor := COALESCE(v_noanchor, false);
  SELECT d.* INTO v_last FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  v_first := NOT FOUND; -- P1632 r1
  IF NOT FOUND THEN -- P1631 r4: every draft of the thread was deleted; start again from the thread root, which still carries the copy of the pressed message
    IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
    SELECT r.conversation_id, r.id, r.forwarded_from_message_id, (SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = r.forwarded_from_message_id) -- P1631 r4
      INTO v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_message_id, v_last.source_conversation_id -- P1631 r4
      FROM public.chat_messages r WHERE r.id = p_thread_root AND r.deleted_at IS NULL; -- P1631 r4
    IF v_noanchor THEN -- P1722: the source is the reply sent below, and the Mirror is its conversation
      v_last.source_conversation_id := v_last.mirror_conversation_id;
    ELSIF v_last.source_message_id IS NULL OR v_last.source_conversation_id IS NULL THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
  END IF; -- P1631 r4
  IF v_noanchor AND v_last.mirror_conversation_id IS NULL THEN -- P1722: the root is gone
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_msg := public.send_chat_message(v_last.mirror_conversation_id, v_text, NULL, p_thread_root);
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction, refine_target_id) -- P1631 r5
  VALUES (v_uid, v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_conversation_id, CASE WHEN v_noanchor THEN v_msg.id ELSE v_last.source_message_id END, v_text, p_target) -- P1631 r5; P1722: a root with no copied message reads from the reply just sent
  RETURNING id INTO v_id; -- a unique_violation (a race past the lock) rolls the whole call back, the message with it
  -- P1632: a file thread keeps reading its file; a changed card keeps its story link, its locked visibility and the plan for the other half (offered once for the whole chain)
  SELECT d.* INTO v_prev FROM public.clarify_drafts d -- P1632
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND d.kind = 'point' AND d.state = 'done' AND d.point_id IS NOT NULL AND NOT d.waiting AND (p_target IS NULL OR d.id = p_target) -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1; -- P1632
  IF FOUND AND v_prev.first_published_at IS NOT NULL THEN -- P1632 r1: after a published card a new message makes a new point: private, unlinked, with a plan and an offer of its own (this run names no reason, so Publish asks for it)
    UPDATE public.clarify_drafts d SET story_plan = CASE WHEN public._clarify_verified(v_uid) THEN 'ask' ELSE 'none' END, source_file_id = v_prev.source_file_id WHERE d.id = v_id; -- P1632 r1
  ELSIF FOUND THEN -- P1632
    UPDATE public.clarify_drafts d SET story_plan = v_prev.story_plan, reason_line_ids = v_prev.reason_line_ids, plan_lines = v_prev.plan_lines, offer_state = v_prev.offer_state, -- P1632
           plan_group = COALESCE(v_prev.plan_group, v_prev.id), source_file_id = v_prev.source_file_id, -- P1632
           link_story_id = v_prev.link_story_id, visibility_locked = v_prev.visibility_locked, -- P1632
           visibility = CASE WHEN v_prev.visibility_locked THEN v_prev.visibility ELSE d.visibility END -- P1632
     WHERE d.id = v_id; -- P1632
  ELSE -- P1632
    PERFORM public._clarify_apply_start(v_id); -- P1632
    UPDATE public.clarify_drafts d SET story_plan = 'ask' WHERE d.id = v_id AND v_first AND d.link_story_id IS NULL AND public._clarify_verified(v_uid); -- P1632 r1: "New point": its story is offered after Publish (spec section 2). This run names no reason, so Publish asks for it
  END IF; -- P1632
  UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632
   WHERE d.id = v_id AND d.source_file_id IS NULL; -- P1632
  UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id; -- P1631 r4: send_chat_message stamps the message with clock_timestamp(); the run must not be older than its own message
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'message_id', v_msg.id, 'thread_root_id', v_last.thread_root_id, 'mirror_conversation_id', v_last.mirror_conversation_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.clarify_draft_delete(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_d   public.clarify_drafts;
  v_off jsonb; -- P1632
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0)); -- P1632: a delete now makes the other half
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state IN ('queued', 'running') THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'busy');
  END IF;
  IF v_d.point_id IS NOT NULL AND public._point_has_live_share(v_d.point_id) THEN -- P1631 publish
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1631 publish
  END IF; -- P1631 publish
  IF v_d.point_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.points p WHERE p.id = v_d.point_id AND p.visibility = 'public'::public.content_visibility) THEN -- P1722 S6: a public Clarify point keeps its draft while its owner exists
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1722 S6
  END IF; -- P1722 S6
  IF v_d.kind = 'story' AND v_d.story_published_at IS NOT NULL AND v_d.published_story_id IS NULL THEN -- P1632 r1: its story was deleted: the card can go, and it offers nothing
    DELETE FROM public.clarify_drafts d WHERE d.id = v_d.id; -- P1632 r1
    RETURN jsonb_build_object('status', 'ok', 'point_kept', false, 'offer', NULL); -- P1632 r1
  END IF; -- P1632 r1
  IF v_d.kind = 'story' AND v_d.story_published_at IS NOT NULL THEN -- P1632: a published story keeps its draft
    RETURN jsonb_build_object('status', 'refused', 'code', 'published'); -- P1632
  END IF; -- P1632
  -- P1632: the other half is offered when the first half goes, and only when no other version of it is left (before the delete: the offer copies from the row)
  IF (CASE WHEN v_d.kind = 'story' THEN NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.owner_id = v_uid AND o.thread_root_id = v_d.thread_root_id AND o.kind = 'story' AND o.id <> v_d.id AND o.state NOT IN ('failed', 'capped') -- P1632 r1: a correction that never became a story is no other version
                                                     AND (o.id = v_d.prior_draft_id OR o.prior_draft_id = v_d.id OR o.basis_draft_id = v_d.basis_draft_id)) -- P1632 r1: any other version, not only the neighbour
          ELSE v_d.state IN ('done', 'refused') AND v_d.first_published_at IS NULL -- P1632
               AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts o WHERE o.owner_id = v_uid AND o.thread_root_id = v_d.thread_root_id AND o.kind = 'point' AND o.id <> v_d.id AND o.state = 'done' -- P1632
                                 AND (o.id = v_d.plan_group OR o.plan_group IN (v_d.id, v_d.plan_group))) END) THEN -- P1632
    v_off := public._clarify_offer_second(v_d.id, false, NULL); -- P1632
  END IF; -- P1632
  UPDATE public.clarify_drafts d SET prior_draft_id = v_d.prior_draft_id WHERE d.prior_draft_id = v_d.id AND d.owner_id = v_uid; -- P1632 r1: the versions on both sides stay one chain
  DELETE FROM public.clarify_drafts d WHERE d.id = v_d.id;
  LOOP -- P1632 r1: the hidden versions that hold typed words go with the last card made on them
    DELETE FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.thread_root_id = v_d.thread_root_id AND d.kind = 'story' AND d.waiting -- P1632 r1
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts e WHERE e.prior_draft_id = d.id); -- P1632 r1
    EXIT WHEN NOT FOUND; -- P1632 r1
  END LOOP; -- P1632 r1
  RETURN jsonb_build_object('status', 'ok', 'point_kept', EXISTS (SELECT 1 FROM public.points p WHERE p.id = v_d.point_id), 'offer', v_off); -- P1632
END;
$$;

CREATE OR REPLACE FUNCTION public._clarify_begin(p_draft uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  -- 100,000 characters of conversation at about 3 per token is about 33,000 tokens; with the 23,000 of the bundled prompt the call stays inside the
  -- 63,000 input tokens that canvas_max_usd reserves for. The handler trims again by its own estimate before it calls the model.
  c_chars       constant integer := 100000;
  c_rows        constant integer := 2000;
  v_d           public.clarify_drafts;
  v_since       timestamptz;
  v_src         public.chat_messages;
  v_root        uuid;
  v_outside     boolean;
  v_session     boolean;
  v_thread_ids  uuid[];
  v_chat_ids    uuid[];
  v_locked      uuid[];
  v_all         uuid[];
  v_thread_chars integer;
  v_refs        text[];
  v_spend       uuid;
  v_usd         numeric;
  v_source      jsonb;
  v_thread      jsonb;
  v_chat        jsonb;
  v_already     jsonb;
  v_text        text;
  v_owner_msgs  jsonb; -- P1631 r3
  v_latest      text; -- P1631 r3
  v_latest_id   uuid; -- P1631 r4
  v_scope       text; -- P1631 scope
  v_anchor      uuid; -- P1631 chat scope fixes
  v_event       boolean; -- P1631 event only
  v_mirror      boolean; -- P1722: the source is the owner's own Mirror
  v_warn        boolean := true; -- P1722: the Public warning, false only for a draft read from the owner's own typed words
  v_lines       jsonb; -- P1632: the pressed row, split when it is a pasted conversation
  v_paste       uuid; -- P1632: the source the pressed row was split into
  v_split       boolean := false; -- P1632
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    -- a dead run: charged in full, failed
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN -- P1631
    -- a draft nobody started within the abandon window is failed `abandoned`, as get_clarify_thread already reports it -- P1631
    PERFORM public._clarify_sweep(v_d.owner_id); -- P1631
    RETURN jsonb_build_object('status', 'failed'); -- P1631
  END IF; -- P1631
  IF public._clarify_reply_wait(v_d) IS NOT NULL THEN -- P1632 r1
    RETURN public._clarify_reply_wait(v_d); -- P1632 r1
  END IF; -- P1632 r1
  IF COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'recording' THEN -- P1631 recording
    RETURN public._clarify_begin_recording(p_draft); -- P1631 recording: a live recording reads transcribe_messages, never chat_messages
  END IF; -- P1631 recording

  v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
  IF v_since IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'no_access', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- the table-privacy exclusions below apply at an EVENT only: in a DM or a group a recording is the conversation -- P1631 event only
  SELECT COALESCE((SELECT c.kind = 'event' FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id), false) INTO v_event; -- P1631 event only
  SELECT COALESCE((SELECT c.kind = 'mirror' AND c.owner_id = v_d.owner_id FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id), false) INTO v_mirror; -- P1722
  -- a whole-chat thread outlives its anchor: when the anchor was deleted or its author erased, the run moves to the newest eligible top-level row (the same filter as clarify_start_chat's anchor) -- P1631 chat scope fixes
  IF COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'chat' -- P1631 chat scope fixes
     AND NOT EXISTS (SELECT 1 FROM public.chat_messages sm WHERE sm.id = v_d.source_message_id AND sm.thread_root_id = v_d.thread_root_id AND sm.deleted_at IS NULL) THEN -- P1722 V1: an anchor-less New point thread's source is the owner's own reply inside the thread; never replaced by an older Mirror row
    SELECT m.id INTO v_anchor FROM public.chat_messages m -- P1631 chat scope fixes
     WHERE m.conversation_id = v_d.source_conversation_id AND m.kind = 'message' AND m.context_conversation_id IS NULL -- P1631 chat scope fixes
       AND (m.thread_root_id IS NULL -- P1631 chat scope fixes
            OR (v_mirror AND m.is_transcription -- P1722 T2: the same rule as clarify_start_chat: in the Mirror a transcribed line inside an outside-rounds root (a stored recording) is an anchor
                AND EXISTS (SELECT 1 FROM public.chat_messages r WHERE r.id = m.thread_root_id AND r.system_kind IS NOT NULL)))
       AND m.system_kind IS NULL AND m.deleted_at IS NULL AND m.created_at >= v_since AND m.created_at <= v_d.created_at -- P1631 chat scope fixes
       AND (NOT v_event OR m.is_transcription = false) -- P1631 event only
       AND (NOT v_mirror OR public._clarify_mirror_row_ok(m, v_d.owner_id)) -- P1722: in the Mirror never a card, a forward or a Clarify or canvas thread row
       AND public._clarify_row_text(m) IS NOT NULL -- P1631 chat scope fixes
     ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1631 chat scope fixes
    IF v_anchor IS NOT NULL AND v_anchor IS DISTINCT FROM v_d.source_message_id THEN -- P1631 chat scope fixes
      UPDATE public.clarify_drafts d SET source_message_id = v_anchor WHERE d.id = p_draft AND d.state = 'queued'; -- P1631 chat scope fixes
      v_d.source_message_id := v_anchor; -- P1631 chat scope fixes
    END IF; -- P1631 chat scope fixes
  END IF; -- P1631 chat scope fixes
  SELECT m.* INTO v_src FROM public.chat_messages m
   WHERE m.id = v_d.source_message_id AND m.deleted_at IS NULL AND m.created_at >= v_since;
  IF NOT FOUND OR public._clarify_row_text(v_src) IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  SELECT COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') INTO v_scope; -- P1631 scope: read before the row selection, which depends on it

  -- the pressed message's thread, as clarify_chat_message copies it: an outside-rounds root carries its message alone; a session thread is wider
  v_root := COALESCE(v_src.thread_root_id, v_src.id);
  SELECT r.system_kind = 'outside_rounds', EXISTS (SELECT 1 FROM public.transcribe_session_threads st WHERE st.root_message_id = r.id)
    INTO v_outside, v_session FROM public.chat_messages r WHERE r.id = v_root;
  v_session := COALESCE(v_session, false);
  v_outside := COALESCE(v_outside, false) AND NOT v_session AND NOT v_mirror; -- P1722 V2: in the Mirror a recording's lines are the replies of its outside-rounds root, so they are the thread

  v_thread_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.chat_messages x
         WHERE NOT v_outside AND (x.id = v_root OR x.thread_root_id = v_root) AND x.id <> v_src.id
           AND NOT (v_scope = 'chat' AND v_event AND v_src.system_kind IS NOT NULL) -- P1631 event only: at an event a whole-chat run never reads the thread of a round or session root
           AND x.conversation_id = v_d.source_conversation_id
           AND x.kind = 'message' AND x.context_conversation_id IS NULL
           AND (NOT v_mirror OR public._clarify_mirror_row_ok(x, v_d.owner_id)) -- P1722
           AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_d.created_at
         ORDER BY x.created_at DESC, x.id DESC
         LIMIT CASE WHEN v_session THEN 720 ELSE 100 END) s
       WHERE COALESCE(s.before, 0) < c_chars / 2);
  -- P1632 r1: a long or pasted answer to "What did you take from it?" goes whole, as a row of the thread (the instruction and the owner's messages keep their 500 characters). In a thread on a pressed message it is no source row.
  IF v_d.reply_message_id IS NOT NULL AND v_d.reply_message_id <> v_src.id AND (char_length(public._clarify_reply_words(v_d)) > 500 OR public._clarify_has_label(v_d.reply_text)) AND NOT (v_d.reply_message_id = ANY (v_thread_ids)) THEN -- P1632 r1
    v_thread_ids := v_thread_ids || ARRAY(SELECT x.id FROM public.chat_messages x WHERE x.id = v_d.reply_message_id AND x.author_id = v_d.owner_id AND x.deleted_at IS NULL); -- P1632 r1
  END IF; -- P1632 r1
  SELECT COALESCE(sum(public._mirror_ask_row_chars(x)), 0) INTO v_thread_chars
    FROM public.chat_messages x WHERE x.id = ANY (v_thread_ids || ARRAY[v_src.id]);

  -- the main chat of the source conversation up to the press, newest first within what is left of the budget
  v_chat_ids := ARRAY(
      SELECT s.id FROM (
        SELECT x.id, sum(public._mirror_ask_row_chars(x)) OVER (ORDER BY x.created_at DESC, x.id DESC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
          FROM public.chat_messages x
         WHERE x.conversation_id = v_d.source_conversation_id
           AND (x.thread_root_id IS NULL -- P1631 scope
                OR (v_scope = 'chat' AND (NOT v_event OR NOT EXISTS (SELECT 1 FROM public.chat_messages r -- P1631 event only: a whole chat also reads ordinary thread replies; at an event never a round, outside-rounds or session thread
                      WHERE r.id = x.thread_root_id AND (r.system_kind IS NOT NULL -- P1631 scope
                            OR EXISTS (SELECT 1 FROM public.transcribe_session_threads st WHERE st.root_message_id = r.id)))))) -- P1631 event only
           AND (v_scope <> 'chat' OR NOT v_event OR x.system_kind IS NULL) -- P1631 event only: at an event a whole-chat run never sends a round-thread or session root row
           AND (NOT v_event OR x.is_transcription = false OR x.author_id = v_d.owner_id) -- P1631 event only: at an event surrounding chat is typed messages and the presser's own transcribed lines, in every scope
           AND x.kind = 'message' AND x.context_conversation_id IS NULL
           AND (NOT v_mirror OR public._clarify_mirror_row_ok(x, v_d.owner_id)) -- P1722: forwards and shared cards are never model rows in the Mirror
           AND x.id <> v_src.id AND NOT (x.id = ANY (v_thread_ids))
           AND x.deleted_at IS NULL AND x.created_at >= v_since AND x.created_at <= v_d.created_at
         ORDER BY x.created_at DESC, x.id DESC LIMIT c_rows) s
       WHERE COALESCE(s.before, 0) < GREATEST(c_chars - v_thread_chars, 0));

  -- ONE lock pass over every row read, FOR SHARE SKIP LOCKED (see _mirror_begin_job): a row an erase or an edit holds is never read, never sent, and
  -- absent from derived_refs, which are computed from exactly the rows locked and read below.
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
    SELECT m.id FROM public.chat_messages m
     WHERE m.id = ANY (v_thread_ids || v_chat_ids || ARRAY[v_src.id])
     ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
  IF NOT (v_src.id = ANY (v_locked)) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1631
  END IF;
  v_thread_ids := ARRAY(SELECT u FROM unnest(v_thread_ids) u WHERE u = ANY (v_locked));
  v_chat_ids   := ARRAY(SELECT u FROM unnest(v_chat_ids) u WHERE u = ANY (v_locked));
  v_all := v_thread_ids || v_chat_ids || ARRAY[v_src.id];
  -- P1722: the Public warning is skipped only when the source is the owner's Mirror and every row read is a typed message or voice note of the owner's own
  -- (no transcribed line, forward or shared card). Any other draft warns, and so does a draft whose rows are unknown (the column default is true).
  v_warn := NOT (v_mirror AND NOT EXISTS (
    SELECT 1 FROM public.chat_messages w
     WHERE w.id = ANY (v_all)
       AND NOT (w.kind = 'message' AND w.author_id = v_d.owner_id AND w.is_transcription = false
                AND w.forwarded_from_message_id IS NULL AND w.attachment_id IS NULL)));

  -- erasure takes this lock exclusively before it scrubs derived work; TRY, never wait (a wait while holding the rows above could close a cycle)
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- P1631
  END IF;

  -- the source row again, now that it is locked: an edit or an erase may have changed it
  SELECT m.* INTO v_src FROM public.chat_messages m WHERE m.id = v_src.id;
  v_text := public._clarify_row_text(v_src);
  IF v_src.deleted_at IS NOT NULL OR v_text IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_src.author_id = v_d.owner_id THEN v_text := public._clarify_full_text(v_src, v_d.owner_id); END IF; -- P1632: the whole answer, not the 4,000 characters the chat shows
  v_source := jsonb_build_object('id', v_src.id, 'text', left(v_text, CASE WHEN v_src.author_id = v_d.owner_id AND v_d.reply_text IS NOT NULL THEN 10000 ELSE 4000 END), 'is_pressed', true, -- P1632
                                 'pressed_author', CASE WHEN v_src.author_id = v_d.owner_id THEN 'owner' ELSE 'other' END); -- P1631 r3: who wrote the pressed row, never a name
  IF v_scope <> 'message' THEN -- P1631 scope
    v_source := v_source - 'pressed_author'; -- P1631 scope: a thread or a whole chat is the subject, so no one row's author is aimed at
  END IF; -- P1631 scope
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', CASE WHEN t.id = v_d.reply_message_id THEN left(public._clarify_full_text(t, v_d.owner_id), 10000) ELSE left(public._clarify_row_text(t), 4000) END) ORDER BY t.created_at, t.id), '[]'::jsonb) -- P1632 r1
    INTO v_thread FROM public.chat_messages t
   WHERE t.id = ANY (v_thread_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
    INTO v_chat FROM public.chat_messages t
   WHERE t.id = ANY (v_chat_ids) AND t.deleted_at IS NULL AND public._clarify_row_text(t) IS NOT NULL;

  -- whose words are in it, from exactly the rows read
  SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(t.author_id)), NULL) INTO v_refs
    FROM public.chat_messages t WHERE t.id = ANY (v_all) AND t.deleted_at IS NULL AND t.author_id IS NOT NULL;

  -- the owner's newest draft, or the one a Mention in chat named: the statement a refine starts from -- P1631 r5 (moved above already_drafted, which leaves it out)
  SELECT p.statement, d3.id INTO v_latest, v_latest_id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id -- P1631 r3
   WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id AND NOT d3.waiting -- P1631 r3; P1632
   ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1; -- P1631 r5: the named card first, then the newest

  -- the points this presser already made from this conversation: not to be repeated
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND public._clarify_may_repeat(d2, v_d, v_all) /* P1632 r1 */; -- P1631 r6: every done card, the refined one too (an instruction run may still answer `new`)
  -- points already published into this chat that the presser can read are not to be repeated either: live cards only, never from before the presser could read the chat -- P1631 scope
  SELECT v_already || COALESCE(jsonb_agg(q.statement ORDER BY q.created_at, q.point_id), '[]'::jsonb) INTO v_already FROM ( -- P1631 scope
    SELECT p.statement, s.created_at, s.point_id FROM public.point_chat_shares s -- P1631 scope
      JOIN public.chat_messages m ON m.id = s.message_id JOIN public.points p ON p.id = s.point_id -- P1631 scope
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 scope
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since -- P1631 scope
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only: at an event not a card inside a round, outside-rounds or session thread
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
       AND NOT EXISTS (SELECT 1 FROM public.clarify_drafts d4 WHERE d4.owner_id = v_d.owner_id AND (d4.source_conversation_id = v_d.source_conversation_id -- P1631 scope
                              OR NOT public._clarify_may_repeat(d4, v_d, v_all)) -- P1632 r1: a file's point is not sent by way of its card either
                        AND d4.state = 'done' AND d4.point_id = s.point_id)) q; -- P1631 scope: same point once

  -- what the owner typed in this thread (their own directions, newest 20, oldest first) -- P1631 r3
  SELECT COALESCE(jsonb_agg(left(o.body, 500) ORDER BY o.created_at, o.id), '[]'::jsonb) INTO v_owner_msgs FROM ( -- P1631 r3
    SELECT COALESCE(public._clarify_full_text(m, v_d.owner_id), m.body) AS body /* P1632 r1: judged whole */, m.created_at, m.id FROM public.chat_messages m -- P1631 r3
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message' -- P1631 r3
       AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1631 r3
       AND m.created_at <= v_d.created_at -- P1631 r4
       AND public._clarify_may_direct(m, v_d.owner_id) -- P1632 r1
     ORDER BY m.created_at DESC, m.id DESC LIMIT 20) o; -- P1631 r3

  -- the words behind those statements are in this run too: their authors' refs are this draft's refs (so erasing one of them reaches this draft) -- P1631
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631
    UNION -- P1631
    SELECT unnest(d2.derived_refs) AS ref -- P1631
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id -- P1631
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r; -- P1631
  -- the same for the points published into this chat that are in already_drafted: the refs of the drafts that made them (same filter: live card, readable by the presser) -- P1631 review fixes
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631 review fixes
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631 review fixes
    UNION -- P1631 review fixes
    SELECT unnest(d5.derived_refs) AS ref FROM public.clarify_drafts d5 -- P1631 review fixes
     WHERE d5.state = 'done' AND d5.point_id IN ( -- P1631 review fixes
       SELECT s.point_id FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 review fixes
        WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 review fixes
          AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only: the same set as already_drafted
                AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
          AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since)) r; -- P1631 review fixes
  -- and the publisher's own ref for each published point shown: their words are the statement (so erasing the publisher reaches this draft) -- P1631 adversary fixes
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM ( -- P1631 adversary fixes
    SELECT unnest(COALESCE(v_refs, '{}')) AS ref -- P1631 adversary fixes
    UNION -- P1631 adversary fixes
    SELECT public._chat_author_ref(s.shared_by) AS ref FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id -- P1631 adversary fixes
     WHERE s.conversation_id = v_d.source_conversation_id AND m.deleted_at IS NULL -- P1631 adversary fixes
       AND (NOT v_event OR m.thread_root_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.chat_messages rr WHERE rr.id = m.thread_root_id -- P1631 event only
             AND (rr.system_kind IS NOT NULL OR EXISTS (SELECT 1 FROM public.transcribe_session_threads sst WHERE sst.root_message_id = rr.id)))) -- P1631 adversary fixes
       AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id AND m.created_at >= v_since) r; -- P1631 adversary fixes

  -- the draft row, and its state again: another start may have run while this one waited
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;

  -- P1632: a conversation the owner pasted goes as its split lines, without labels, in every scope; the last line stands where the message stood. The rows sent are the lines, never the message.
  -- P1632 r1: only now, when the run is certain: a run that stops before leaves no source row
  v_lines := public._clarify_split_rows(jsonb_build_array(jsonb_build_object('id', v_src.id, 'text', v_text)), v_d.owner_id, v_d.thread_root_id); -- P1632
  IF jsonb_array_length(v_lines) > 0 AND (v_lines -> 0 ->> 'id')::uuid IS DISTINCT FROM v_src.id THEN -- P1632
    v_split := true; -- P1632
    SELECT l.source_id INTO v_paste FROM public.clarify_source_lines l WHERE l.id = (v_lines -> 0 ->> 'id')::uuid; -- P1632
    v_source := (v_source - 'id' - 'text') || (v_lines -> -1); -- P1632
  END IF; -- P1632
  v_thread := public._clarify_split_rows(v_thread, v_d.owner_id, v_d.thread_root_id); -- P1632 r1: each list by itself (the function tests every row)
  v_chat := public._clarify_split_rows(v_chat, v_d.owner_id, v_d.thread_root_id); -- P1632 r1
  IF v_split THEN -- P1632
    v_thread := v_thread || (v_lines - -1); -- P1632
  END IF; -- P1632
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e JOIN public.clarify_source_lines l ON l.id = (e ->> 'id')::uuid) THEN -- P1632
    v_split := true; -- P1632
    v_warn := true; -- P1632: another person's words may be in it
  END IF; -- P1632

  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), updated_at = now(), public_warning_needed = v_warn, -- P1722
         sent_ids = CASE WHEN v_split THEN ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_thread || v_chat || jsonb_build_array(v_source)) e) ELSE v_all END, -- P1632
         source_file_id = COALESCE(v_paste, d.source_file_id), -- P1632
         source_ids = d.source_ids || ARRAY(SELECT DISTINCT q FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id, unnest(d2.source_ids) q -- P1632 r1: the sources behind already_drafted, as derived_refs above
                                             WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND NOT (q = ANY (d.source_ids)) AND public._clarify_may_repeat(d2, v_d, v_all)), -- P1632 r1
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id ELSE NULL END -- P1631 r7: only a run with an instruction refines a card
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend, -- P1631
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', public._clarify_instruction(v_d), -- P1632 r1
    'source_message', v_source,
    'thread', v_thread,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', v_owner_msgs, -- P1631 r3
    'latest_draft', v_latest, -- P1631 r3
    'scope', v_scope); -- P1631 scope
END;
$function$
;

CREATE OR REPLACE FUNCTION public._clarify_complete_run(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid, p_topics jsonb DEFAULT NULL, p_kept uuid[] DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_out  jsonb;
  v_conv uuid;
  v_root uuid;
  v_rd   public.clarify_drafts; -- P1632
  v_ids  uuid[] := '{}'; -- P1632
  v_plan jsonb; -- P1632
BEGIN
  SELECT d.* INTO v_rd FROM public.clarify_drafts d WHERE d.id = p_draft; -- P1632: no lock, the kind never changes
  IF v_rd.kind = 'story' THEN -- P1632
    RETURN public._clarify_story_complete(p_draft, p_result, p_usd, p_run); -- P1632
  END IF; -- P1632
  IF p_topics IS NOT NULL THEN -- P1733 r9: only a run that may store a set inserts rows referencing the Mirror conversation
    SELECT d.mirror_conversation_id, d.thread_root_id INTO v_conv, v_root FROM public.clarify_drafts d WHERE d.id = p_draft; -- no lock: read only to name the rows
    PERFORM public._clarify_hold_mirror(v_conv, v_root); -- P1733 r9: before _clarify_complete locks the draft
  END IF;
  v_out := public._clarify_complete(p_draft, p_result, p_usd, p_run);
  IF p_topics IS NOT NULL AND v_out ->> 'status' IN ('done', 'refused') THEN
    BEGIN
      PERFORM public._clarify_topics_store(p_draft, p_run, p_topics, p_kept);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'clarify topics: store failed (%)', SQLSTATE;
      v_out := v_out || jsonb_build_object('topics_error', SQLSTATE); -- P1733 r4: the edge function logs this code; the draft is unaffected
    END;
  END IF;
  -- P1632: the plan for the other half. Reasons come from the topic the draft is about: the picked topic's stored ones, or a press's drafted topic, else the first topic that has any.
  IF v_out ->> 'status' IN ('done', 'refused') AND ( -- P1632
       (v_rd.topic_pick AND EXISTS (SELECT 1 FROM public.clarify_topics t JOIN public.clarify_topic_sets ts ON ts.id = t.set_id WHERE t.draft_id = p_draft AND ts.has_reasons)) -- P1632 r1: only when the run asked for reasons
       OR (v_rd.is_press AND NOT v_rd.topic_pick AND (EXISTS (SELECT 1 FROM public.clarify_thread_starts st WHERE st.root_id = v_rd.thread_root_id) -- P1632 r1: a thread started by the new screen
           OR (jsonb_typeof(p_topics) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_topics) = 'array' THEN p_topics ELSE '[]'::jsonb END) e -- P1632 r1
                WHERE jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'reason_row_ids') = 'array'))))) THEN -- P1632 r1: the edge function of before this spec sends no such list: nothing new is planned
    BEGIN -- P1632
      IF v_rd.topic_pick THEN -- P1632
        SELECT t.reason_ids INTO v_ids FROM public.clarify_topics t WHERE t.draft_id = p_draft LIMIT 1; -- P1632
      ELSIF jsonb_typeof(p_topics) = 'array' THEN -- P1632
        SELECT ARRAY(SELECT CASE WHEN jsonb_typeof(r) = 'string' AND (r #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (r #>> '{}')::uuid END -- P1632
                       FROM jsonb_array_elements(x.e -> 'reason_row_ids') r) INTO v_ids -- P1632
          FROM jsonb_array_elements(p_topics) WITH ORDINALITY AS x(e, o) -- P1632
         WHERE jsonb_typeof(x.e) = 'object' AND jsonb_typeof(x.e -> 'reason_row_ids') = 'array' -- P1632
           AND (COALESCE(x.e -> 'drafted' = 'true'::jsonb, false) -- P1632: a drafted topic without reasons means none: another topic's reason is not this point's
                OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) z WHERE jsonb_typeof(z) = 'object' AND z -> 'drafted' = 'true'::jsonb)) -- P1632
         ORDER BY jsonb_array_length(x.e -> 'reason_row_ids') = 0, x.o LIMIT 1; -- P1632
      END IF; -- P1632
      v_ids := ARRAY(SELECT u FROM unnest(COALESCE(v_ids, '{}')) WITH ORDINALITY AS q(u, o) -- P1632: only rows this run read and kept
                      WHERE u IS NOT NULL AND u = ANY (COALESCE((SELECT d.sent_ids FROM public.clarify_drafts d WHERE d.id = p_draft), '{}')) AND (p_kept IS NULL OR u = ANY (p_kept)) ORDER BY o); -- P1632
      v_plan := public._clarify_story_plan(p_draft, v_ids); -- P1632
      v_out := v_out || jsonb_build_object('found_point', v_plan -> 'found_point', 'found_story', v_plan -> 'found_story', -- P1632
                                           'next_draft_id', v_plan -> 'next_draft_id', 'next_state', v_plan -> 'next_state'); -- P1632
    EXCEPTION WHEN OTHERS THEN -- P1632: the paid draft is never lost to its other half
      RAISE WARNING 'clarify story plan: failed (%)', SQLSTATE; -- P1632
      v_out := v_out || jsonb_build_object('plan_error', SQLSTATE); -- P1632
    END; -- P1632
  END IF; -- P1632
  RETURN v_out;
END;
$function$;

CREATE OR REPLACE FUNCTION public._clarify_topics_store(p_draft uuid, p_run uuid, p_topics jsonb, p_kept uuid[])
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d      public.clarify_drafts;
  v_scope  text;
  v_room   uuid;
  v_read   uuid[];
  v_start  timestamptz;
  v_oldest timestamptz;
  v_newest timestamptz;
  v_seat   uuid;
  v_since  timestamptz;
  v_pm     integer;
  v_pn     integer;
  v_set    uuid;
  v_cited  uuid[];
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND OR NOT v_d.is_press OR v_d.spend_id IS DISTINCT FROM p_run OR v_d.state NOT IN ('done', 'refused') THEN
    RETURN NULL;
  END IF;
  IF p_topics IS NULL OR jsonb_typeof(p_topics) <> 'array' OR jsonb_array_length(p_topics) = 0 THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.clarify_topic_sets s WHERE s.press_draft_id = p_draft) THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(t.scope, 'message'), t.recording_room_id INTO v_scope, v_room FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id;
  v_scope := COALESCE(v_scope, 'message');
  IF EXISTS (SELECT 1 FROM public.clarify_sources fs WHERE fs.id = v_d.source_file_id AND fs.kind = 'file') THEN -- P1632
    v_scope := 'file'; -- P1632
  END IF; -- P1632
  v_read := CASE WHEN p_kept IS NULL THEN v_d.sent_ids ELSE ARRAY(SELECT u FROM unnest(v_d.sent_ids) u WHERE u = ANY (p_kept)) END;
  IF COALESCE(cardinality(v_read), 0) = 0 THEN
    RETURN NULL;
  END IF;

  -- the partial-read line (spec Solution 6): only where older lines existed and were not read. It may over-report (an older line the press would not have read
  -- anyway), never under-report; the sentence stays true either way ("Read the last ~N minutes." / "Read the latest N messages.").
  IF v_scope = 'recording' THEN
    IF v_room IS NULL THEN
      RETURN NULL;
    END IF;
    SELECT min(x.spoken_at) INTO v_start FROM public.transcribe_messages x WHERE x.room_id = v_room;
    SELECT min(x.spoken_at), max(x.spoken_at) INTO v_oldest, v_newest FROM public.transcribe_messages x WHERE x.id = ANY (v_read);
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_room AND m.profile_id = v_d.owner_id;
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.transcribe_messages x
          WHERE x.room_id = v_room AND x.spoken_at < v_oldest AND NULLIF(btrim(x.text), '') IS NOT NULL
            AND ((v_d.rec_kind = 'round' AND x.dest_kind = 'round' AND x.dest_round_id = v_d.rec_round_id AND x.dest_table_no = v_d.rec_table_no)
                 OR (v_d.rec_kind = 'own' AND x.member_id = v_seat)
                 OR v_d.rec_kind = 'room')) THEN
      v_pm := GREATEST(1, ceil(extract(epoch FROM (v_newest - v_oldest)) / 60))::integer;
    END IF;
  ELSIF v_scope IN ('chat', 'thread', 'message') THEN -- P1733 r4: a message press reads its surrounding chat too, and the trim can drop it
    SELECT min(m.created_at) INTO v_oldest FROM public.chat_messages m WHERE m.id = ANY (v_read);
    v_since := public._chat_access_since(v_d.source_conversation_id, v_d.owner_id);
    IF cardinality(v_read) < cardinality(v_d.sent_ids) OR EXISTS (
         SELECT 1 FROM public.chat_messages x
          WHERE x.conversation_id = v_d.source_conversation_id AND x.kind = 'message' AND x.deleted_at IS NULL
            AND x.created_at < v_oldest AND (v_since IS NULL OR x.created_at >= v_since)) THEN
      v_pn := cardinality(v_read);
    END IF;
  END IF;

  INSERT INTO public.clarify_topic_sets (owner_id, thread_root_id, press_draft_id, mirror_conversation_id, source_conversation_id, source_message_id, scope,
                                          room_id, rec_start, read_ids, derived_refs, partial_minutes, partial_messages,
                                          press_created_at, press_id, -- P1733 r13
                                          source_id) -- P1632: the set goes when the file or pasted conversation it was made from goes
  VALUES (v_d.owner_id, v_d.thread_root_id, v_d.id, v_d.mirror_conversation_id, v_d.source_conversation_id, v_d.source_message_id, v_scope,
          v_room, v_start, v_read, v_d.derived_refs, v_pm, v_pn,
          v_d.created_at, v_d.id, -- P1632
          (SELECT fs.id FROM public.clarify_source_lines l JOIN public.clarify_sources fs ON fs.id = l.source_id WHERE l.id = ANY (v_read) ORDER BY fs.expires_at, fs.id LIMIT 1)) -- P1632; P1733 r13: the press's place in the thread, kept when its card is deleted
  RETURNING id INTO v_set;
  UPDATE public.clarify_topic_sets ts SET has_reasons = EXISTS (SELECT 1 FROM jsonb_array_elements(p_topics) e WHERE jsonb_typeof(e) = 'object' AND jsonb_typeof(e -> 'reason_row_ids') = 'array') WHERE ts.id = v_set; -- P1632 r1
  PERFORM public._clarify_topics_add(v_set, p_topics, 0, CASE WHEN v_d.state = 'done' THEN v_d.id END);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.set_id = v_set) THEN
    DELETE FROM public.clarify_topic_sets s WHERE s.id = v_set; -- the set this call just made, empty
    RETURN NULL;
  END IF;
  -- the drafted point is one of the topics: when the model marked none, it is the topic that shares the most rows with the draft's cited lines
  IF v_d.state = 'done' AND NOT EXISTS (SELECT 1 FROM public.clarify_topics t WHERE t.draft_id = v_d.id) THEN
    v_cited := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(COALESCE(v_d.cited -> 'a', '[]'::jsonb) || COALESCE(v_d.cited -> 'b', '[]'::jsonb)) e);
    UPDATE public.clarify_topics t SET draft_id = v_d.id
     WHERE t.id = (SELECT c.id FROM public.clarify_topics c
                    WHERE c.set_id = v_set AND c.row_ids && v_cited
                    ORDER BY (SELECT count(*) FROM unnest(c.row_ids) u WHERE u = ANY (v_cited)) DESC, c.position
                    LIMIT 1);
  END IF;
  RETURN v_set;
END;
$function$;

CREATE OR REPLACE FUNCTION public.clarify_publish(p_draft uuid, p_client_id uuid DEFAULT NULL::uuid, p_visibility text DEFAULT 'private', p_warning_ack boolean DEFAULT false, p_expected_statement text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp' -- P1722 X3: the older trigger functions on points and story_points name `points` unqualified (see the header); every reference below is still schema-qualified
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_d      public.clarify_drafts;
  v_p      public.points;
  v_pos   public.point_positions."position"%TYPE;
  v_has_pos boolean;
  v_kind   text;
  v_thread uuid;
  v_live   public.chat_messages;
  v_mirror boolean := false;
  v_new    uuid;
  v_res    jsonb;
  v_code   text;
  v_tags   text[];
  v_lk     jsonb; -- P1632
  v_off    jsonb; -- P1632
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_visibility IS NULL OR p_visibility NOT IN ('private', 'public') THEN
    RAISE EXCEPTION 'clarify: bad visibility' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft AND d.owner_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'clarify: draft not available' USING ERRCODE = '42501';
  END IF;
  IF v_d.state <> 'done' OR v_d.point_id IS NULL OR v_d.kind <> 'point' OR v_d.waiting THEN -- P1632
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point');
  END IF;
  -- Z2: the owner's position row is locked first, as the position path does (it locks the position, then the point). R1: it is read and locked once; the public copy below is made from this value,
  -- so a withdrawal cannot slip in between the check and the copy. A missing position is answered `no_position` further down, in its old place in the order of checks.
  SELECT pp."position" INTO v_pos FROM public.point_positions pp
   WHERE pp.point_id = v_d.point_id AND pp.user_id = v_uid
   FOR UPDATE;
  v_has_pos := FOUND;
  -- P1722: the draft's point is private until a Public publish replaces it, and public after (a retry, or a re-post of a deleted public card)
  SELECT p.* INTO v_p FROM public.points p
   WHERE p.id = v_d.point_id AND p.first_validator_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_point');
  END IF;
  -- S2: a card already posted for this point in the source chat is the answer to a retry, before any check that the draft's later life may have changed
  SELECT m.* INTO v_live
    FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
   WHERE s.point_id = v_p.id AND s.conversation_id = v_d.source_conversation_id
     AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
   ORDER BY s.created_at DESC LIMIT 1;
  IF FOUND THEN
    UPDATE public.clarify_drafts d SET first_published_at = COALESCE(d.first_published_at, now()) WHERE d.id = v_d.id;
    v_lk := public._clarify_link_story(v_d, v_p.id); -- P1632: a retry checks the link, makes it when it is missing, never twice
    v_off := public._clarify_offer_second(v_d.id, true, NULL); -- P1632: and the offer, once
    RETURN jsonb_build_object('status', 'already', 'message_id', v_live.id, 'conversation_id', v_live.conversation_id, 'thread_root_id', v_live.thread_root_id,
                              'linked', v_lk -> 'linked', 'link_code', v_lk -> 'code', 'offer', v_off); -- P1632
  END IF;
  -- P1632: a locked point whose story is gone is private again, with the normal switch
  IF v_d.link_story_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.stories s WHERE s.id = v_d.link_story_id AND s.author_id = v_uid FOR SHARE) THEN -- P1632 r1: locked or not
    UPDATE public.clarify_drafts d SET visibility = CASE WHEN d.visibility_locked THEN 'private' ELSE d.visibility END, visibility_locked = false, link_story_id = NULL, partner_lost = true, updated_at = now() WHERE d.id = v_d.id; -- P1632 r1
    RETURN jsonb_build_object('status', 'refused', 'code', 'partner_gone'); -- P1632 r1: nothing is published; the next Publish works, unlinked
  END IF; -- P1632
  -- Z1: the wording the screen showed is the wording published; another tab's edit answers `changed`
  IF p_expected_statement IS NOT NULL AND btrim(p_expected_statement) IS DISTINCT FROM btrim(v_p.statement) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'changed');
  END IF;
  -- S4: what the user saw is what is published. A stale screen, or an old caller, never publishes something other than it showed.
  IF p_visibility IS DISTINCT FROM v_d.visibility THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'visibility_changed');
  END IF;
  IF v_d.visibility = 'public' AND v_p.visibility = 'private'::public.content_visibility AND v_d.public_warning_needed AND NOT COALESCE(p_warning_ack, false) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_warning');
  END IF;
  IF NOT public._clarify_is_latest(v_d) THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'earlier_version');
  END IF;
  IF NOT v_has_pos THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'no_position');
  END IF;
  SELECT c.kind INTO v_kind FROM public.chat_conversations c WHERE c.id = v_d.source_conversation_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'refused', 'code', 'needs_target');
  END IF;
  IF v_kind = 'mirror' THEN -- P1722: the card goes back into the same Mirror main chat; no picker is needed. Only the owner's own Mirror can be a source.
    IF v_d.source_conversation_id IS DISTINCT FROM v_d.mirror_conversation_id THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'needs_target');
    END IF;
    v_mirror := true;
  END IF;
  IF NOT v_mirror THEN
    -- a reply in a thread publishes into that thread, while the thread root is still there and readable; anything else goes to the main chat
    SELECT r.id INTO v_thread
      FROM public.chat_messages s
      JOIN public.chat_messages r ON r.id = s.thread_root_id
     WHERE s.id = v_d.source_message_id AND r.conversation_id = v_d.source_conversation_id AND r.deleted_at IS NULL
       AND s.deleted_at IS NULL -- P1631 publish fixes: a deleted reply goes to the main chat
       AND r.thread_root_id IS NULL
       AND r.created_at >= COALESCE(public._chat_access_since(r.conversation_id, v_uid), 'infinity'::timestamptz);
    IF v_thread IS NULL AND COALESCE((SELECT t.scope FROM public.clarify_threads t WHERE t.root_id = v_d.thread_root_id), 'message') = 'thread' THEN -- P1631 into thread: a point about the whole thread
      SELECT s.id INTO v_thread FROM public.chat_messages s -- P1631 into thread: the pressed first message is the thread root
       WHERE s.id = v_d.source_message_id AND s.conversation_id = v_d.source_conversation_id AND s.deleted_at IS NULL -- P1631 into thread
         AND s.thread_root_id IS NULL -- P1631 into thread
         AND s.created_at >= COALESCE(public._chat_access_since(s.conversation_id, v_uid), 'infinity'::timestamptz); -- P1631 into thread
    END IF; -- P1631 into thread
  END IF; -- P1722: a Mirror source never posts into a thread (the Mirror agent answers inside a message's thread, which would otherwise route the card there)

  IF v_d.visibility = 'public' AND v_p.visibility = 'private'::public.content_visibility THEN
    -- S1: a point another account has answered is never replaced (the replacement deletes the private point and, with it, their positions and history). A card posted before P1722 whose
    -- message was hard-deleted leaves no share row, so this test is on the point itself.
    IF public._clarify_answered(v_p.id, v_uid) THEN
      RETURN jsonb_build_object('status', 'refused', 'code', 'answered');
    END IF;
    -- Public: a new public point replaces the private one, all inside one sub-block. A refusal at any step raises and the block rolls back, so a refused publish leaves the private
    -- point, the owner's position and the draft pointer exactly as they were (a returned 'refused' alone would not undo the writes before it).
    IF EXISTS (SELECT 1 FROM public.point_chat_shares x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.point_chat_stories x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.letter_point_responses x WHERE x.point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.event_round_tables x WHERE x.topic_point_id = v_p.id)
       OR EXISTS (SELECT 1 FROM public.badge_points x WHERE x.point_id = v_p.id)
       OR v_p.superseded_by IS NOT NULL -- T1: deleting the private point would cut a supersede chain (incoming links SET NULL; the replacement carries no outgoing one)
       OR EXISTS (SELECT 1 FROM public.points x WHERE x.superseded_by = v_p.id) THEN -- T1
      RETURN jsonb_build_object('status', 'refused', 'code', 'point_linked');
    END IF;
    -- S8: the system tags the private point carries (the story st tags a link synced onto it) go to the public one; a canvas_ box tag cannot (a public point may not carry one)
    SELECT COALESCE(array_agg(t ORDER BY t), '{}') INTO v_tags FROM unnest(v_p.system_tags) t WHERE lower(t) NOT LIKE 'canvas\_%';
    BEGIN
      INSERT INTO public.points (statement, first_validator_id, visibility, tags, system_tags)
      VALUES (v_p.statement, v_uid, 'public'::public.content_visibility, COALESCE(v_p.tags, '{}'), v_tags)
      RETURNING id INTO v_new;
      -- one fresh owner position, the value read and locked above (the private point's history and any other position go with it)
      INSERT INTO public.point_positions (point_id, user_id, "position")
      VALUES (v_new, v_uid, v_pos);
      -- the owner's own links move to the public point (a private story may hold a public point; the reverse is what P586 forbids)
      UPDATE public.story_points sp SET point_id = v_new WHERE sp.point_id = v_p.id;
      UPDATE public.story_point_history h SET point_id = v_new WHERE h.point_id = v_p.id;
      UPDATE public.canvas_draft_points cp SET point_id = v_new WHERE cp.point_id = v_p.id;
      UPDATE public.canvas_added_stories cs SET point_id = v_new WHERE cs.point_id = v_p.id;
      UPDATE public.clarify_drafts d SET point_id = v_new, updated_at = now() WHERE d.point_id = v_p.id;
      UPDATE public.clarify_drafts d SET link_point_id = v_new, visibility = CASE WHEN d.visibility_locked THEN 'public' ELSE d.visibility END, updated_at = now() -- P1632: the owner's story drafts follow the point
       WHERE d.link_point_id = v_p.id AND d.owner_id = v_uid AND d.story_published_at IS NULL; -- P1632
      UPDATE public.clarify_thread_starts ts SET partner_point_id = v_new WHERE ts.partner_point_id = v_p.id AND ts.owner_id = v_uid; -- P1632
      DELETE FROM public.points p WHERE p.id = v_p.id;
      v_res := public._point_chat_publish(v_new, v_d.source_conversation_id, v_thread, p_client_id, v_d.id);
      IF v_res ->> 'status' IS DISTINCT FROM 'published' THEN
        RAISE EXCEPTION '%', COALESCE(v_res ->> 'code', 'not_available') USING ERRCODE = 'P1722';
      END IF;
      v_lk := public._clarify_link_story(v_d, v_new); -- P1632: the link is part of the same Publish
      IF v_d.link_story_id IS NOT NULL AND NOT (v_lk ->> 'linked')::boolean THEN -- P1632 r1
        RAISE EXCEPTION '%', COALESCE(v_lk ->> 'code', 'not_linked') USING ERRCODE = 'P1722'; -- P1632: nothing is published
      END IF; -- P1632
    EXCEPTION WHEN SQLSTATE 'P1722' THEN
      GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT;
      RETURN jsonb_build_object('status', 'refused', 'code', v_code);
    END;
  ELSE
    BEGIN -- P1632: the card and the link together
      v_res := public._point_chat_publish(v_p.id, v_d.source_conversation_id, v_thread, p_client_id, v_d.id);
      IF v_res ->> 'status' = 'published' THEN -- P1632
        v_lk := public._clarify_link_story(v_d, v_p.id); -- P1632
        IF v_d.link_story_id IS NOT NULL AND NOT (v_lk ->> 'linked')::boolean THEN -- P1632 r1
          RAISE EXCEPTION '%', COALESCE(v_lk ->> 'code', 'not_linked') USING ERRCODE = 'P1722'; -- P1632
        END IF; -- P1632
      END IF; -- P1632
    EXCEPTION WHEN SQLSTATE 'P1722' THEN -- P1632
      GET STACKED DIAGNOSTICS v_code = MESSAGE_TEXT; -- P1632
      RETURN jsonb_build_object('status', 'refused', 'code', v_code); -- P1632
    END; -- P1632
  END IF;
  IF v_res ->> 'status' = 'published' THEN
    UPDATE public.clarify_drafts d SET first_published_at = COALESCE(d.first_published_at, now()) WHERE d.id = v_d.id;
    v_off := public._clarify_offer_second(v_d.id, true, NULL); -- P1632: the other half, once, in the same transaction
    v_res := v_res || jsonb_build_object('linked', COALESCE((v_lk ->> 'linked')::boolean, false), 'link_code', COALESCE(v_lk -> 'code', CASE WHEN v_d.partner_lost THEN to_jsonb('partner_gone'::text) END), 'offer', v_off); -- P1632 r1
  END IF;
  RETURN v_res;
END;
$function$;

CREATE OR REPLACE FUNCTION public._clarify_source_make(p_owner uuid, p_root uuid, p_kind text, p_name text, p_text text, p_cut boolean, p_total integer, p_message uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_text   text := left(COALESCE(p_text, ''), 200000);
  v_total  integer := GREATEST(COALESCE(p_total, char_length(COALESCE(p_text, ''))), char_length(COALESCE(p_text, '')));
  v_parse  jsonb;
  v_name   text;
  v_label  text;
  v_id     uuid;
  v_lines  jsonb;
  v_blocks jsonb;
  v_speakers text[];
BEGIN
  IF btrim(v_text) = '' THEN
    RETURN NULL;
  END IF;
  SELECT pr.name INTO v_name FROM public.profiles pr WHERE pr.id = p_owner;
  v_parse := public._clarify_parse_speakers(v_text, v_name);
  IF (v_parse ->> 'clear')::boolean THEN
    v_blocks := (SELECT jsonb_agg(jsonb_build_object('text', b ->> 'text', 'speaker', public._clarify_name_norm(b ->> 'speaker'), 'end', b -> 'end') ORDER BY (b ->> 'n')::int)
                   FROM jsonb_array_elements(v_parse -> 'blocks') b);
    v_label := v_parse ->> 'owner_label';
    v_speakers := ARRAY(SELECT jsonb_array_elements_text(v_parse -> 'speakers'));
  ELSE
    v_blocks := public._clarify_label_blocks(v_text);
    v_speakers := '{}';
  END IF;
  -- every block is cut into lines that fit the table, so a long block loses nothing
  v_lines := (SELECT jsonb_agg(jsonb_build_object('n', r.rn, 'text', r.t, 'speaker', r.sp, 'end', LEAST(r.en, char_length(v_text))) ORDER BY r.rn) -- P1632 r1
                FROM (SELECT row_number() OVER (ORDER BY x.o, (e ->> 'n')::int) AS rn, e ->> 'text' AS t, x.b ->> 'speaker' AS sp,
                             -- P1632 r1: where the block ends in the text, less the pieces of it that come after this one
                             (x.b ->> 'end')::int - COALESCE(sum(char_length(e ->> 'text') + 1) OVER (PARTITION BY x.o ORDER BY (e ->> 'n')::int DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS en -- P1632 r1
                        FROM jsonb_array_elements(v_blocks) WITH ORDINALITY AS x(b, o), LATERAL jsonb_array_elements(CASE WHEN char_length(x.b ->> 'text') <= 1500 AND strpos(x.b ->> 'text', E'\n') = 0 AND strpos(x.b ->> 'text', E'\r') = 0 -- P1632 r1: a short block is one line as it is: the splitter is not called tens of thousands of times
                             THEN jsonb_build_array(jsonb_build_object('n', 1, 'text', btrim(x.b ->> 'text'))) ELSE public._clarify_split_text(x.b ->> 'text') END) e WHERE btrim(e ->> 'text') <> '') r); -- P1632 r1
  IF v_lines IS NULL OR jsonb_array_length(v_lines) = 0 THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.clarify_sources (owner_id, thread_root_id, kind, name, chars_total, chars_kept, cut, mode, owner_label, speakers, message_id, text_hash)
  VALUES (p_owner, p_root, p_kind, left(p_name, 200), v_total, char_length(v_text), COALESCE(p_cut, false) OR v_total > char_length(v_text), 'tick', v_label, -- P1632 r1: always ticked, a name picks nothing
 v_speakers,
          p_message, CASE WHEN p_message IS NOT NULL THEN md5(COALESCE(p_text, '')) END)
  RETURNING id INTO v_id;
  INSERT INTO public.clarify_source_lines (source_id, owner_id, n, speaker, text, end_pos) -- P1632 r1
  SELECT v_id, p_owner, (l ->> 'n')::int, l ->> 'speaker', l ->> 'text', (l ->> 'end')::int FROM -- P1632 r1
 jsonb_array_elements(v_lines) l;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_source_make(uuid, uuid, text, text, text, boolean, integer, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_full_text(x public.chat_messages, p_owner uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE((SELECT b.reply_text FROM public.clarify_drafts b
                    WHERE x.author_id = p_owner AND x.thread_root_id IS NOT NULL AND b.owner_id = p_owner AND b.thread_root_id = x.thread_root_id
                      AND (b.reply_message_id = x.id OR (b.reply_message_id IS NULL AND b.source_message_id = x.id)) AND x.edited_at IS NULL -- P1632 r1: in a thread on a pressed message only reply_message_id names the reply; an edit drops the part the message never showed
                      AND b.reply_text IS NOT NULL AND btrim(left(b.reply_text, 4000)) = btrim(x.body) ORDER BY b.reply_message_id IS NOT DISTINCT FROM x.id DESC, b.created_at LIMIT 1), -- P1632 r1
                  public._clarify_row_text(x));
$function$;
REVOKE ALL ON FUNCTION public._clarify_full_text(public.chat_messages, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_start_file(p_name text, p_text text, p_truncated boolean DEFAULT false, p_total integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid  uuid := auth.uid();
  v_act  public.clarify_drafts;
  v_root public.chat_messages;
  v_src  uuid;
  v_s    public.clarify_sources;
  v_id   uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_text IS NULL OR char_length(p_text) > 2000000 OR (p_name IS NOT NULL AND char_length(p_name) > 200) THEN
    RAISE EXCEPTION 'clarify: bad file' USING ERRCODE = '22023';
  END IF;
  IF btrim(p_text) = '' THEN
    RETURN jsonb_build_object('status', 'empty');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  SELECT d.* INTO v_act FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running') ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'busy', 'thread_root_id', v_act.thread_root_id, 'mirror_conversation_id', v_act.mirror_conversation_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public._clarify_text_labels(left(p_text, 200000)) y WHERE CASE WHEN y.counts THEN y.rest <> '' ELSE btrim(y.l) <> '' END) THEN -- P1632 r1: labels and no words
    RETURN jsonb_build_object('status', 'empty'); -- P1632 r1
  END IF; -- P1632 r1
  v_root := public._clarify_new_root(v_uid, jsonb_build_object('file_name', left(COALESCE(NULLIF(btrim(p_name), ''), 'file'), 200)));
  IF v_root.id IS NULL THEN
    RETURN jsonb_build_object('status', 'no_mirror');
  END IF;
  v_src := public._clarify_source_make(v_uid, v_root.id, 'file', COALESCE(NULLIF(btrim(p_name), ''), 'file'), p_text, p_truncated, p_total);
  IF v_src IS NULL THEN
    RAISE EXCEPTION 'clarify: bad file' USING ERRCODE = '22023'; -- the root made above is rolled back with the call
  END IF;
  SELECT s.* INTO v_s FROM public.clarify_sources s WHERE s.id = v_src;
  INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, source_file_id)
  VALUES (v_uid, v_root.conversation_id, v_root.id, v_root.conversation_id, v_root.id, v_src)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'thread_root_id', v_root.id, 'mirror_conversation_id', v_root.conversation_id,
                            'source_id', v_src, 'mode', v_s.mode, 'cut', v_s.cut, 'chars_kept', v_s.chars_kept, 'chars_total', v_s.chars_total);
END;
$function$;
REVOKE ALL ON FUNCTION public.clarify_start_file(text, text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clarify_start_file(text, text, boolean, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public._clarify_begin_file(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  -- tokens, counted as the edge function's estimateTokens counts (a third of the letters and digits, one for every other character) plus 40 a row for its id and quotes: what is left of the
  -- 60,000-token limit after Clarify's own rules (spec section 5: about 23,000), with room left over for the owner's messages on a follow-up run
  c_tokens   constant integer := 21000;
  v_msgs     jsonb;
  v_latest   text;
  v_latest_id uuid;
  v_already  jsonb;
  v_d        public.clarify_drafts;
  v_s        public.clarify_sources;
  v_ids      uuid[];
  v_locked   uuid[];
  v_rows     jsonb;
  v_first    jsonb;
  v_rest     jsonb;
  v_read     integer;
  v_spend    uuid;
  v_usd      numeric;
  v_m        public.chat_messages; -- P1632 r1
  v_reply    jsonb := '[]'::jsonb; -- P1632 r1
  v_cost     integer := 0; -- P1632 r1
  v_text     text; -- P1632 r1
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF public._clarify_reply_wait(v_d) IS NOT NULL THEN -- P1632 r1
    RETURN public._clarify_reply_wait(v_d); -- P1632 r1
  END IF; -- P1632 r1
  SELECT s.* INTO v_s FROM public.clarify_sources s WHERE s.id = v_d.source_file_id AND s.owner_id = v_d.owner_id AND s.expires_at > now();
  IF NOT FOUND THEN
    IF v_d.state = 'queued' AND v_d.reply_message_id IS NOT NULL AND v_d.basis_draft_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.message_id = v_d.reply_message_id AND s.owner_id = v_d.owner_id AND s.expires_at <= now()) THEN -- P1632 r1: the file expired after the owner answered "What did you take from it?": the answer alone
      UPDATE public.clarify_drafts d SET source_file_id = NULL, source_ids = array_remove(d.source_ids, v_d.source_file_id) WHERE d.id = p_draft AND d.state = 'queued'; -- P1632 r1
      RETURN public._clarify_begin(p_draft); -- P1632 r1
    END IF; -- P1632 r1
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  -- P1632 r1: a long answer to "What did you take from it?" goes whole, as rows of its own after the file's lines (the instruction keeps its 500 characters); a pasted one as its split lines
  IF char_length(public._clarify_reply_words(v_d)) > 500 OR public._clarify_has_label(v_d.reply_text) THEN -- P1632 r1
    SELECT m.* INTO v_m FROM public.chat_messages m WHERE m.id = v_d.reply_message_id AND m.author_id = v_d.owner_id AND m.deleted_at IS NULL; -- P1632 r1
    IF FOUND THEN -- P1632 r1
      v_text := left(public._clarify_full_text(v_m, v_d.owner_id), 10000); -- P1632 r1
      -- counted as the lines are. It is split only once the money is reserved (a run that stops before leaves no source row), so a paste counts for as many rows as it can give: one a line, and one a 500 characters
      v_cost := 40 * CASE WHEN public._clarify_has_label(v_text) THEN 1 + char_length(v_text) / 500 + char_length(regexp_replace(v_text, '[^\r\n]', '', 'g')) ELSE 1 END -- P1632 r1
                + char_length(v_text) - (char_length(regexp_replace(v_text, '[^0-9A-Za-z]', '', 'g')) * 2) / 3; -- P1632 r1
    END IF; -- P1632 r1
  END IF; -- P1632 r1
  -- the lines that fit: in order, the first one always
  v_ids := ARRAY(SELECT q.id FROM (
                   SELECT t.id, t.n, sum(t.tok) OVER (ORDER BY t.n) AS upto
                     FROM (SELECT l.id, l.n, 40 + char_length(l.text) - (char_length(regexp_replace(l.text, '[^0-9A-Za-z]', '', 'g')) * 2) / 3 AS tok
                             FROM public.clarify_source_lines l WHERE l.source_id = v_s.id) t) q
                  WHERE q.upto <= CASE WHEN v_d.instruction IS NULL THEN c_tokens ELSE c_tokens - 5000 END - v_cost /* P1632 r1 */ OR q.n = 1 ORDER BY q.n);
  IF COALESCE(cardinality(v_ids), 0) = 0 THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
    SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids) ORDER BY l.n FOR SHARE SKIP LOCKED) q;
  IF cardinality(v_locked) <> cardinality(v_ids) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.n), '[]'::jsonb), COALESCE(sum(char_length(l.text)), 0)
    INTO v_rows, v_read FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids);
  IF cardinality(v_ids) = (SELECT count(*) FROM public.clarify_source_lines l WHERE l.source_id = v_s.id) THEN -- P1632 r1: every line was read: the labels and line breaks the lines do not hold are not a cut
    v_read := v_s.chars_kept; -- P1632 r1
  ELSE -- P1632 r1
    -- how far into the file the last line read reaches: the lines' own length leaves out labels and line breaks. A file stored before end_pos has none -- P1632 r1
    v_read := LEAST(COALESCE((SELECT max(l.end_pos) FROM public.clarify_source_lines l WHERE l.id = ANY (v_ids)), v_read), v_s.chars_kept - 1); -- P1632 r1
  END IF; -- P1632 r1
  v_first := v_rows -> 0;
  v_rest := COALESCE((SELECT jsonb_agg(e ORDER BY o) FROM jsonb_array_elements(v_rows) WITH ORDINALITY x(e, o) WHERE o > 1), '[]'::jsonb);
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  -- a typed message or "Another point" in the file's thread: the same file, the owner's directions, the card being changed and the points already made here (as _clarify_begin reads them)
  SELECT p.statement, d3.id INTO v_latest, v_latest_id FROM public.clarify_drafts d3 JOIN public.points p ON p.id = d3.point_id
   WHERE d3.thread_root_id = v_d.thread_root_id AND d3.owner_id = v_d.owner_id AND d3.state = 'done' AND d3.id <> v_d.id
   ORDER BY (v_d.instruction IS NOT NULL AND d3.id IS NOT DISTINCT FROM v_d.refine_target_id) DESC, d3.created_at DESC, d3.id DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.thread_root_id = v_d.thread_root_id AND d2.state = 'done';
  SELECT COALESCE(jsonb_agg(left(o.body, 500) ORDER BY o.created_at, o.id), '[]'::jsonb) INTO v_msgs FROM (
    SELECT COALESCE(public._clarify_full_text(m, v_d.owner_id), m.body) AS body /* P1632 r1: judged whole */, m.created_at, m.id FROM public.chat_messages m
     WHERE m.thread_root_id = v_d.thread_root_id AND m.author_id = v_d.owner_id AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL
       AND m.created_at <= v_d.created_at
       AND public._clarify_may_direct(m, v_d.owner_id) -- P1632 r1
     ORDER BY m.created_at DESC, m.id DESC LIMIT 20) o;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  IF v_text IS NOT NULL THEN -- P1632 r1
    v_reply := public._clarify_split_rows(jsonb_build_array(jsonb_build_object('id', v_m.id, 'text', v_text)), v_d.owner_id, v_d.thread_root_id); -- P1632 r1
    v_rest := v_rest || v_reply; -- P1632 r1
  END IF; -- P1632 r1
  -- a file always shows the public warning, in the owner's Mirror too (spec section 4)
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL, derived_refs = '{}', updated_at = now(), public_warning_needed = true,
         sent_ids = v_ids || ARRAY(SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(v_reply) e), -- P1632 r1
         source_ids = d.source_ids || ARRAY(SELECT DISTINCT q FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id, unnest(d2.source_ids) q -- P1632 r1: the sources behind already_drafted
                                             WHERE d2.owner_id = v_d.owner_id AND d2.thread_root_id = v_d.thread_root_id AND d2.state = 'done' AND NOT (q = ANY (d.source_ids))), -- P1632 r1
         refine_target_id = CASE WHEN v_d.instruction IS NOT NULL THEN v_latest_id END
   WHERE d.id = p_draft;
  RETURN jsonb_build_object(
    'status', 'run', 'draft_id', p_draft, 'run_token', v_spend, 'owner_id', v_d.owner_id, 'reserved_usd', v_usd,
    'owner_instruction', public._clarify_instruction(v_d), -- P1632 r1
    'source_message', jsonb_build_object('id', v_first ->> 'id', 'text', v_first ->> 'text', 'is_pressed', true),
    'thread', '[]'::jsonb, 'surrounding_chat', v_rest, 'already_drafted', v_already, 'owner_messages', v_msgs, 'latest_draft', v_latest, 'scope', 'chat',
    'file_cut', jsonb_build_object('chars_read', v_read, 'chars_total', v_s.chars_total, 'cut', v_read < v_s.chars_kept OR v_s.cut)); -- P1632 r1: the size before any cut
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_file(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_begin_file(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public._clarify_topic_rows(p_set uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_s      public.clarify_topic_sets;
  v_since  timestamptz;
  v_seat   uuid;
  v_live   uuid[];
  v_locked uuid[];
  v_rows   jsonb;
  v_refs   text[];
  v_mirror boolean;
  v_warn   boolean := true;
  v_flive  uuid[]; -- P1632
  v_flock  uuid[]; -- P1632
BEGIN
  SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = p_set;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'source_gone');
  END IF;
  v_since := public._chat_access_since(v_s.source_conversation_id, v_s.owner_id);
  IF v_since IS NULL THEN
    RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
  END IF;
  IF v_s.scope = 'recording' THEN
    SELECT m.id INTO v_seat FROM public.transcribe_room_members m WHERE m.room_id = v_s.room_id AND m.profile_id = v_s.owner_id;
    IF v_seat IS NULL THEN
      RETURN jsonb_build_object('status', 'gone', 'code', 'no_access');
    END IF;
    v_live := ARRAY(SELECT x.id FROM public.transcribe_messages x
                     WHERE x.id = ANY (v_s.read_ids) AND x.room_id = v_s.room_id AND NULLIF(btrim(x.text), '') IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT x.id FROM public.transcribe_messages x WHERE x.id = ANY (v_live) ORDER BY x.spoken_at, x.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(t.text, 4000)) ORDER BY t.spoken_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.transcribe_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(m.profile_id)), NULL) INTO v_refs
      FROM public.transcribe_room_members m
     WHERE m.id IN (SELECT t.member_id FROM public.transcribe_messages t WHERE t.id = ANY (v_locked));
  ELSE
    SELECT COALESCE((SELECT c.kind = 'mirror' AND c.owner_id = v_s.owner_id FROM public.chat_conversations c WHERE c.id = v_s.source_conversation_id), false) INTO v_mirror;
    v_live := ARRAY(SELECT m.id FROM public.chat_messages m
                     WHERE m.id = ANY (v_s.read_ids) AND m.conversation_id = v_s.source_conversation_id
                       AND m.deleted_at IS NULL AND m.created_at >= v_since AND public._clarify_row_text(m) IS NOT NULL);
    SELECT COALESCE(array_agg(q.id), '{}') INTO v_locked FROM (
      SELECT m.id FROM public.chat_messages m WHERE m.id = ANY (v_live) ORDER BY m.created_at, m.id FOR SHARE SKIP LOCKED) q;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'text', left(public._clarify_row_text(t), 4000)) ORDER BY t.created_at, t.id), '[]'::jsonb)
      INTO v_rows FROM public.chat_messages t WHERE t.id = ANY (v_locked);
    SELECT array_remove(array_agg(DISTINCT public._chat_author_ref(t.author_id)), NULL) INTO v_refs
      FROM public.chat_messages t WHERE t.id = ANY (v_locked) AND t.author_id IS NOT NULL;
    -- the Public warning is skipped only as _clarify_begin skips it: the owner's own Mirror, every row read a typed message or voice note of the owner's own
    v_warn := NOT (v_mirror AND cardinality(v_locked) > 0 AND NOT EXISTS (
      SELECT 1 FROM public.chat_messages w
       WHERE w.id = ANY (v_locked)
         AND NOT (w.kind = 'message' AND w.author_id = v_s.owner_id AND w.is_transcription = false
                  AND w.forwarded_from_message_id IS NULL AND w.attachment_id IS NULL)));
    -- P1632: the lines of a file or pasted conversation of the owner's that the set read
    v_flive := ARRAY(SELECT l.id FROM public.clarify_source_lines l JOIN public.clarify_sources fs ON fs.id = l.source_id -- P1632
                      WHERE l.id = ANY (v_s.read_ids) AND fs.owner_id = v_s.owner_id AND fs.thread_root_id = v_s.thread_root_id AND fs.expires_at > now() -- P1632
                        AND NOT EXISTS (SELECT 1 FROM public.chat_messages dm WHERE dm.id = fs.message_id AND (dm.deleted_at IS NOT NULL OR dm.edited_at > fs.created_at))); -- P1632; P1632 r1: an edited message's old lines are not used
    IF cardinality(v_flive) > 0 THEN -- P1632
      SELECT COALESCE(array_agg(q.id), '{}') INTO v_flock FROM ( -- P1632
        SELECT l.id FROM public.clarify_source_lines l WHERE l.id = ANY (v_flive) ORDER BY l.source_id, l.n FOR SHARE SKIP LOCKED) q; -- P1632
      SELECT v_rows || COALESCE(jsonb_agg(jsonb_build_object('id', l.id, 'text', l.text) ORDER BY l.source_id, l.n), '[]'::jsonb) INTO v_rows -- P1632
        FROM public.clarify_source_lines l WHERE l.id = ANY (v_flock); -- P1632
      v_live := v_live || v_flive; -- P1632
      v_locked := v_locked || v_flock; -- P1632
      v_warn := true; -- P1632
    END IF; -- P1632
  END IF;
  IF NOT pg_try_advisory_xact_lock_shared(hashtext('p1520_mirror_context')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'rows', v_rows, 'ids', to_jsonb(v_locked), 'live', to_jsonb(v_live),
                            'refs', to_jsonb(COALESCE(v_refs, '{}')), 'warn', v_warn);
END;
$function$;

CREATE OR REPLACE FUNCTION public._clarify_begin_topic(p_draft uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_t       public.clarify_topics;
  v_s       public.clarify_topic_sets;
  v_r       jsonb;
  v_ids     uuid[];
  v_live    uuid[];
  v_focus   uuid[];
  v_src     jsonb;
  v_chat    jsonb;
  v_already jsonb;
  v_refs    text[];
  v_usd     numeric;
  v_spend   uuid;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF v_d.state IN ('done', 'refused', 'failed', 'capped') THEN
    RETURN jsonb_build_object('status', v_d.state);
  END IF;
  IF v_d.state = 'running' THEN
    IF v_d.started_at > now() - interval '5 minutes' THEN
      RETURN jsonb_build_object('status', 'busy');
    END IF;
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;
  IF v_d.updated_at < now() - interval '5 minutes' THEN
    PERFORM public._clarify_sweep(v_d.owner_id);
    RETURN jsonb_build_object('status', 'failed');
  END IF;

  SELECT t.* INTO v_t FROM public.clarify_topics t WHERE t.draft_id = p_draft;
  IF FOUND THEN
    SELECT s.* INTO v_s FROM public.clarify_topic_sets s WHERE s.id = v_t.set_id;
  END IF;
  IF v_t.id IS NULL OR v_s.id IS NULL OR v_s.owner_id IS DISTINCT FROM v_d.owner_id THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  v_r := public._clarify_topic_rows(v_s.id);
  IF v_r ->> 'status' = 'busy' THEN
    RETURN jsonb_build_object('status', 'busy', 'reason', 'locked');
  END IF;
  IF v_r ->> 'status' <> 'ok' THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = COALESCE(v_r ->> 'code', 'source_gone'), updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_ids  := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'ids') e);
  v_live := ARRAY(SELECT (e #>> '{}')::uuid FROM jsonb_array_elements(v_r -> 'live') e);
  v_focus := ARRAY(SELECT u FROM unnest(v_t.row_ids) u WHERE u = ANY (v_ids));
  IF cardinality(v_focus) = 0 THEN
    IF v_t.row_ids && v_live THEN
      RETURN jsonb_build_object('status', 'busy', 'reason', 'locked'); -- an erase or an edit holds the topic's rows
    END IF;
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'source_gone', updated_at = now() WHERE d.id = p_draft AND d.state = 'queued';
    RETURN jsonb_build_object('status', 'gone');
  END IF;

  -- the newest of the topic's rows is the source row; every other row of the set is context, oldest first
  SELECT x.e INTO v_src FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o)
   WHERE (x.e ->> 'id')::uuid = ANY (v_focus) ORDER BY x.o DESC LIMIT 1;
  SELECT COALESCE(jsonb_agg(x.e ORDER BY x.o), '[]'::jsonb) INTO v_chat FROM jsonb_array_elements(v_r -> 'rows') WITH ORDINALITY AS x(e, o); -- P1733 r1: every row of the set, the source row included, in time order

  -- the points this presser already made from this conversation: not to be repeated; their refs are this run's refs too (as in _clarify_begin)
  SELECT COALESCE(jsonb_agg(p.statement ORDER BY d2.created_at, d2.id), '[]'::jsonb) INTO v_already
    FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
   WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND public._clarify_may_repeat(d2, v_d, v_ids); -- P1632 r1
  SELECT array_remove(array_agg(DISTINCT r.ref), NULL) INTO v_refs FROM (
    SELECT jsonb_array_elements_text(v_r -> 'refs') AS ref
    UNION
    SELECT unnest(d2.derived_refs) AS ref
      FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id
     WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done') r;

  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF v_d.state <> 'queued' THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  v_usd := (public._mirror_limits() ->> 'canvas_max_usd')::numeric;
  v_spend := public._mirror_reserve(v_d.owner_id, 'canvas', v_usd);
  IF v_spend IS NULL THEN
    UPDATE public.clarify_drafts d SET state = 'capped', error_code = 'cap', updated_at = now() WHERE d.id = p_draft;
    RETURN jsonb_build_object('status', 'capped');
  END IF;
  UPDATE public.clarify_drafts d
     SET state = 'running', started_at = now(), spend_id = v_spend, error_code = NULL,
         derived_refs = COALESCE(v_refs, '{}'), sent_ids = v_ids, updated_at = now(),
         source_ids = d.source_ids || ARRAY(SELECT DISTINCT q FROM public.clarify_drafts d2 JOIN public.points p ON p.id = d2.point_id, unnest(d2.source_ids) q -- P1632 r1: the sources behind already_drafted, as derived_refs above
                                             WHERE d2.owner_id = v_d.owner_id AND d2.source_conversation_id = v_d.source_conversation_id AND d2.state = 'done' AND NOT (q = ANY (d.source_ids)) AND public._clarify_may_repeat(d2, v_d, v_ids)), -- P1632 r1
         public_warning_needed = COALESCE((v_r ->> 'warn')::boolean, true), refine_target_id = NULL
   WHERE d.id = p_draft;

  RETURN jsonb_build_object(
    'status', 'run',
    'draft_id', p_draft,
    'run_token', v_spend,
    'owner_id', v_d.owner_id,
    'reserved_usd', v_usd,
    'owner_instruction', NULL,
    'source_message', v_src || jsonb_build_object('is_pressed', true),
    'thread', '[]'::jsonb,
    'surrounding_chat', v_chat,
    'already_drafted', v_already,
    'owner_messages', '[]'::jsonb,
    'latest_draft', NULL,
    'scope', 'topic',
    'rows_kind', CASE WHEN v_s.scope = 'recording' THEN 'recording' ELSE 'text' END,
    'focus_ids', to_jsonb(v_focus),
    -- P1733 r4: the quote only while one of the topic's rows read now still holds it (get_clarify_topics' rule since r2); otherwise the label goes alone
    'picked_topic', jsonb_build_object('label', v_t.label, 'quote', CASE WHEN v_t.quote IS NOT NULL AND EXISTS ( -- P1733 r4
                      SELECT 1 FROM jsonb_array_elements(v_r -> 'rows') AS x(e) -- P1733 r4
                       WHERE (x.e ->> 'id')::uuid = ANY (v_focus) AND strpos(x.e ->> 'text', v_t.quote) > 0) THEN v_t.quote END)); -- P1733 r4
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_begin_topic(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.clarify_another(p_thread_root uuid, p_instruction text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_last  public.clarify_drafts;
  v_instr text := NULLIF(btrim(COALESCE(p_instruction, '')), '');
  v_id    uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'chat: not authenticated' USING ERRCODE = '42501';
  END IF;
  IF v_instr IS NOT NULL AND char_length(v_instr) > 500 THEN
    RAISE EXCEPTION 'clarify: instruction too long' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('p1631:clarify:' || v_uid::text, 0));
  PERFORM public._clarify_sweep(v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.clarify_threads t WHERE t.root_id = p_thread_root AND t.owner_id = v_uid) THEN -- P1631 r4: the thread's owner only, checked up front as clarify_message does
    RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
  END IF; -- P1631 r4
  SELECT d.* INTO v_last FROM public.clarify_drafts d
   WHERE d.thread_root_id = p_thread_root AND d.owner_id = v_uid AND NOT d.waiting -- P1632
   ORDER BY d.created_at DESC, d.id DESC LIMIT 1;
  IF NOT FOUND THEN -- P1631 r4: every draft of the thread was deleted; start again from the thread root, which still carries the copy of the pressed message
    SELECT r.conversation_id, r.id, r.forwarded_from_message_id, (SELECT m.conversation_id FROM public.chat_messages m WHERE m.id = r.forwarded_from_message_id) -- P1631 r4
      INTO v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_message_id, v_last.source_conversation_id -- P1631 r4
      FROM public.chat_messages r WHERE r.id = p_thread_root AND r.deleted_at IS NULL; -- P1631 r4
    IF v_last.source_message_id IS NULL AND v_last.mirror_conversation_id IS NOT NULL -- P1722: a Mirror New point made from nothing copies no message; the owner's newest live reply in the thread is the source
       AND EXISTS (SELECT 1 FROM public.clarify_threads t JOIN public.chat_conversations c ON c.id = v_last.mirror_conversation_id AND c.kind = 'mirror' AND c.owner_id = v_uid -- P1722
                    WHERE t.root_id = p_thread_root AND t.owner_id = v_uid AND t.scope = 'chat') THEN -- P1722
      v_last.source_conversation_id := v_last.mirror_conversation_id; -- P1722
      SELECT m.id INTO v_last.source_message_id FROM public.chat_messages m -- P1722
       WHERE m.thread_root_id = p_thread_root AND m.author_id = v_uid AND m.kind = 'message' AND m.deleted_at IS NULL AND NULLIF(btrim(m.body), '') IS NOT NULL -- P1722
       ORDER BY m.created_at DESC, m.id DESC LIMIT 1; -- P1722
      IF v_last.source_message_id IS NULL AND EXISTS (SELECT 1 FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now()) THEN -- P1632 r1
        v_last.source_message_id := p_thread_root; -- P1632 r1: a file's thread starts from its root, as clarify_start_file does
      END IF; -- P1632 r1
    END IF; -- P1722
    IF v_last.source_message_id IS NULL OR v_last.source_conversation_id IS NULL THEN -- P1631 r4
      RAISE EXCEPTION 'clarify: thread not available' USING ERRCODE = '42501'; -- P1631 r4
    END IF; -- P1631 r4
  END IF; -- P1631 r4
  IF EXISTS (SELECT 1 FROM public.clarify_drafts d WHERE d.owner_id = v_uid AND d.state IN ('queued', 'running')) THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;
  BEGIN
    INSERT INTO public.clarify_drafts (owner_id, mirror_conversation_id, thread_root_id, source_conversation_id, source_message_id, instruction)
    VALUES (v_uid, v_last.mirror_conversation_id, v_last.thread_root_id, v_last.source_conversation_id, v_last.source_message_id, v_instr)
    RETURNING id INTO v_id;
    PERFORM public._clarify_apply_start(v_id); -- P1632: a thread started from the owner's story keeps its partner
    UPDATE public.clarify_drafts d SET source_file_id = (SELECT s.id FROM public.clarify_sources s WHERE s.thread_root_id = p_thread_root AND s.owner_id = v_uid AND s.kind = 'file' AND s.expires_at > now() LIMIT 1) -- P1632: the same file
     WHERE d.id = v_id; -- P1632
    UPDATE public.clarify_drafts d SET created_at = clock_timestamp() WHERE d.id = v_id; -- P1631 r4: stamped as clarify_message stamps its run
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('status', 'busy');
  END;
  RETURN jsonb_build_object('status', 'started', 'draft_id', v_id, 'thread_root_id', v_last.thread_root_id, 'mirror_conversation_id', v_last.mirror_conversation_id);
END;
$function$
;

CREATE OR REPLACE FUNCTION public._clarify_story_complete(p_draft uuid, p_result jsonb, p_usd numeric, p_run uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_d       public.clarify_drafts;
  v_charge  numeric;
  v_text    text;
  v_cited   text[];
  v_allowed text[];
  v_el      jsonb;
  v_bad     boolean := false;
  v_prior   public.clarify_drafts;
  v_hops    integer := 0;
BEGIN
  SELECT d.* INTO v_d FROM public.clarify_drafts d WHERE d.id = p_draft FOR UPDATE;
  IF NOT FOUND THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run)));
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  v_charge := COALESCE(p_usd, (SELECT s.reserved_usd FROM public.mirror_ai_spend s WHERE s.id = p_run));
  IF v_d.kind <> 'story' OR v_d.state <> 'running' OR v_d.spend_id IS DISTINCT FROM p_run THEN
    IF p_run IS NOT NULL THEN
      PERFORM public._mirror_settle(p_run, v_charge);
    END IF;
    RETURN jsonb_build_object('status', 'gone');
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' OR p_result ->> 'decision' NOT IN ('story', 'ask') THEN
    v_bad := true;
  ELSIF p_result ->> 'decision' = 'ask' THEN
    UPDATE public.clarify_drafts d SET state = 'ask', offer_kind = 'reason', plan_lines = '{}', story_text = NULL, cited_line_ids = '{}', error_code = NULL, updated_at = now() WHERE d.id = v_d.id; -- P1632 r1: an open question; its lines and words stay for the answer
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'refused', 'ask', true);
  ELSE
    v_text := btrim(replace(COALESCE(p_result ->> 'text', ''), '#', ''));
    IF char_length(v_text) NOT BETWEEN 1 AND 10000 OR jsonb_typeof(p_result -> 'cited') IS DISTINCT FROM 'array' OR jsonb_array_length(p_result -> 'cited') NOT BETWEEN 1 AND 60 THEN
      v_bad := true;
    END IF;
    IF NOT v_bad THEN
      v_allowed := ARRAY(SELECT x::text FROM unnest(v_d.sent_ids) x);
      IF public._clarify_reply_words(v_d) IS NOT NULL THEN -- P1632 r1: only what _clarify_story_begin sends
        v_allowed := array_append(v_allowed, 'instruction');
      END IF;
      v_prior := v_d;
      WHILE v_prior.prior_draft_id IS NOT NULL AND v_hops < 20 LOOP
        SELECT p.* INTO v_prior FROM public.clarify_drafts p WHERE p.id = v_prior.prior_draft_id AND p.owner_id = v_d.owner_id;
        EXIT WHEN NOT FOUND;
        v_hops := v_hops + 1;
        IF public._clarify_reply_words(v_prior) IS NOT NULL THEN -- P1632 r1
          v_allowed := array_append(v_allowed, v_prior.id::text);
        END IF;
      END LOOP;
      v_cited := '{}';
      FOR v_el IN SELECT e FROM jsonb_array_elements(p_result -> 'cited') e LOOP
        IF jsonb_typeof(v_el) <> 'string' OR NOT ((v_el #>> '{}') = ANY (v_allowed)) THEN
          v_bad := true;
        ELSIF NOT ((v_el #>> '{}') = ANY (v_cited)) THEN
          v_cited := array_append(v_cited, v_el #>> '{}');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF v_bad THEN
    UPDATE public.clarify_drafts d SET state = 'failed', error_code = 'bad_output', updated_at = now() WHERE d.id = v_d.id;
    PERFORM public._mirror_settle(v_d.spend_id, v_charge);
    RETURN jsonb_build_object('status', 'failed', 'code', 'bad_output');
  END IF;
  UPDATE public.clarify_drafts d
     SET state = 'done', story_text = v_text, story_tags = '{}', cited_line_ids = v_cited, error_code = NULL, updated_at = now()
   WHERE d.id = v_d.id;
  PERFORM public._mirror_settle(v_d.spend_id, v_charge);
  RETURN jsonb_build_object('status', 'done');
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_story_complete(uuid, jsonb, numeric, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._clarify_story_complete(uuid, jsonb, numeric, uuid) TO service_role;
