-- client-safe: additive. New columns on clarify_drafts (granted to the owner's SELECT only where listed), three new tables (owner-only reads, no client writes), two widened CHECK lists
--   (clarify_drafts.state gains 'ticks' and 'ask'; clarify_topic_sets.scope gains 'file'). Nothing a deployed client calls changes shape in this file.
-- new function: _clarify_name_norm, _clarify_parse_speakers, _clarify_split_text, _clarify_line_label, _clarify_has_label, _clarify_strip_labels, _clarify_label_blocks, _clarify_source_make,
--   _clarify_full_text, _clarify_paste_source, _clarify_split_rows, _clarify_reason_rows, _clarify_owner_line_ok, _clarify_can_read_point, _clarify_hashtags
-- Migration: P1632 step A, storage and helpers for the owner's stories in Clarify.
-- Spec: features/p1632_mirror_drafts_linked_owner_stories.md (Invariants, Solution 3, 4, 5)
--
-- What this file adds:
--   1. clarify_drafts: kind (point or story), the story text and its tags, the linked point or story, the doc, the published story id (and a marker that never clears), the cited and ticked
--      line ids, the state of the offer, a separate 10,000-character answer/correction field, the plan for the other half, a waiting flag and the lock on a partner's visibility.
--      Two new states, 'ticks' (a tick list is waiting for the owner) and 'ask' (a question is waiting for the owner's own words).
--   2. clarify_sources + clarify_source_lines: the text of an uploaded file or a pasted conversation as numbered lines, speaker labels stripped from the text, owner-only, 30-day expiry.
--   3. clarify_thread_starts: what a story button asked for (the fixed partner, the doc), kept on the thread because no draft exists until the owner writes.
--   4. clarify_topics.reason_ids: the rows the model named as holding a reason, kept only if they are rows this press read.
--   5. Speaker-name parsing in SQL (spec section 4) and the helpers the later files share.

-- 1. clarify_sources / clarify_source_lines -----------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clarify_sources (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  thread_root_id uuid NOT NULL REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('file', 'paste')),
  name           text CHECK (name IS NULL OR char_length(name) <= 200),
  chars_total    integer NOT NULL CHECK (chars_total >= 0),
  chars_kept     integer NOT NULL CHECK (chars_kept >= 0),
  cut            boolean NOT NULL DEFAULT false,
  mode           text NOT NULL CHECK (mode IN ('owner_named', 'tick', 'none')),
  owner_label    text,
  speakers       text[] NOT NULL DEFAULT '{}',
  -- a pasted conversation: the owner's message it was split from, and the text's fingerprint (an edited message is split again)
  message_id     uuid REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  text_hash      text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '30 days'
);
CREATE INDEX IF NOT EXISTS clarify_sources_owner ON public.clarify_sources (owner_id);
CREATE INDEX IF NOT EXISTS clarify_sources_root ON public.clarify_sources (thread_root_id);
CREATE INDEX IF NOT EXISTS clarify_sources_message ON public.clarify_sources (message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS clarify_sources_expires ON public.clarify_sources (expires_at);
ALTER TABLE public.clarify_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clarify_sources FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.clarify_sources TO service_role;
-- the owner reads what the screen shows (name, size, cut, mode); never the speaker names of the file
GRANT SELECT (id, owner_id, thread_root_id, kind, name, chars_total, chars_kept, cut, mode, created_at, expires_at) ON public.clarify_sources TO authenticated;
DROP POLICY IF EXISTS clarify_sources_select ON public.clarify_sources;
CREATE POLICY clarify_sources_select ON public.clarify_sources FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.clarify_source_lines (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES public.clarify_sources(id) ON DELETE CASCADE,
  owner_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  n         integer NOT NULL CHECK (n > 0),
  speaker   text,
  text      text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  UNIQUE (source_id, n)
);
CREATE INDEX IF NOT EXISTS clarify_source_lines_owner ON public.clarify_source_lines (owner_id);
ALTER TABLE public.clarify_source_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clarify_source_lines FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.clarify_source_lines TO service_role;
-- the speaker label is a server column: the screen and the model see the line without it
GRANT SELECT (id, source_id, owner_id, n, text) ON public.clarify_source_lines TO authenticated;
DROP POLICY IF EXISTS clarify_source_lines_select ON public.clarify_source_lines;
CREATE POLICY clarify_source_lines_select ON public.clarify_source_lines FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));

-- 2. clarify_thread_starts ---------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clarify_thread_starts (
  root_id          uuid PRIMARY KEY REFERENCES public.chat_messages(id) ON DELETE CASCADE,
  owner_id         uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_kind       text NOT NULL CHECK (start_kind IN ('story', 'for_point', 'for_story', 'for_doc')),
  partner_point_id uuid,
  partner_story_id uuid,
  doc_id           uuid,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clarify_thread_starts_owner ON public.clarify_thread_starts (owner_id);
ALTER TABLE public.clarify_thread_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clarify_thread_starts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.clarify_thread_starts TO service_role;
GRANT SELECT ON public.clarify_thread_starts TO authenticated;
DROP POLICY IF EXISTS clarify_thread_starts_select ON public.clarify_thread_starts;
CREATE POLICY clarify_thread_starts_select ON public.clarify_thread_starts FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()));

-- 3. clarify_drafts ----------------------------------------------------------------------------------------------------------------------

ALTER TABLE public.clarify_drafts
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'point' CHECK (kind IN ('point', 'story')),
  ADD COLUMN IF NOT EXISTS story_text text CHECK (story_text IS NULL OR char_length(story_text) BETWEEN 1 AND 10000),
  ADD COLUMN IF NOT EXISTS story_tags text[] NOT NULL DEFAULT '{}',
  -- the partner ids are plain ids, not foreign keys: a partner that was deleted must stay visible as "gone" (an ON DELETE SET NULL would turn it into "no partner" and unlock the visibility)
  ADD COLUMN IF NOT EXISTS link_point_id uuid,
  ADD COLUMN IF NOT EXISTS link_story_id uuid,
  ADD COLUMN IF NOT EXISTS doc_id uuid,
  ADD COLUMN IF NOT EXISTS published_story_id uuid REFERENCES public.stories(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS story_published_at timestamptz,
  ADD COLUMN IF NOT EXISTS cited_line_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS ticked_line_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS offer_state text NOT NULL DEFAULT 'none' CHECK (offer_state IN ('none', 'offered')),
  ADD COLUMN IF NOT EXISTS offer_kind text CHECK (offer_kind IS NULL OR offer_kind IN ('story', 'point', 'ticks', 'reason', 'takeaway')),
  ADD COLUMN IF NOT EXISTS reply_text text CHECK (reply_text IS NULL OR char_length(reply_text) BETWEEN 1 AND 10000),
  ADD COLUMN IF NOT EXISTS story_plan text NOT NULL DEFAULT 'none' CHECK (story_plan IN ('none', 'ready', 'tick', 'ask')),
  ADD COLUMN IF NOT EXISTS reason_line_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS plan_lines uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS owner_line_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS basis_draft_id uuid REFERENCES public.clarify_drafts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS prior_draft_id uuid REFERENCES public.clarify_drafts(id) ON DELETE SET NULL,
  -- the first card of a chain of refined point cards: the second half is offered once for the whole chain
  ADD COLUMN IF NOT EXISTS plan_group uuid,
  ADD COLUMN IF NOT EXISTS waiting boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS visibility_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS source_file_id uuid REFERENCES public.clarify_sources(id) ON DELETE SET NULL;

ALTER TABLE public.clarify_drafts DROP CONSTRAINT IF EXISTS clarify_drafts_state_check;
ALTER TABLE public.clarify_drafts ADD CONSTRAINT clarify_drafts_state_check
  CHECK (state IN ('queued', 'running', 'done', 'refused', 'failed', 'capped', 'ticks', 'ask'));

CREATE INDEX IF NOT EXISTS clarify_drafts_source_file ON public.clarify_drafts (source_file_id) WHERE source_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS clarify_drafts_link_point ON public.clarify_drafts (link_point_id) WHERE link_point_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS clarify_drafts_link_story ON public.clarify_drafts (link_story_id) WHERE link_story_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS clarify_drafts_published_story ON public.clarify_drafts (published_story_id) WHERE published_story_id IS NOT NULL;
-- one story per draft thread chain is not enforced by an index: "once only" is the per-owner lock plus story_published_at on the row (clarify_story_publish)

-- the owner reads their own drafts (the policy is unchanged); these are the new columns the screen needs. Never granted: source_file_id, reason_line_ids, plan_lines, owner_line_ids,
-- basis_draft_id, prior_draft_id (server bookkeeping). Nobody but the server writes any of it: the table keeps no INSERT, UPDATE or DELETE grant.
GRANT SELECT (kind, story_text, story_tags, link_point_id, link_story_id, doc_id, published_story_id, story_published_at, cited_line_ids, ticked_line_ids,
              offer_state, offer_kind, reply_text, story_plan, waiting, visibility_locked)
  ON public.clarify_drafts TO authenticated;

-- 4. clarify_topics.reason_ids, topic sets of a file ---------------------------------------------------------------------------------------

ALTER TABLE public.clarify_topics
  ADD COLUMN IF NOT EXISTS reason_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(reason_ids) <= 8);

ALTER TABLE public.clarify_topic_sets DROP CONSTRAINT IF EXISTS clarify_topic_sets_scope_check;
ALTER TABLE public.clarify_topic_sets ADD CONSTRAINT clarify_topic_sets_scope_check CHECK (scope IN ('message', 'thread', 'chat', 'recording', 'file'));
ALTER TABLE public.clarify_topic_sets ADD COLUMN IF NOT EXISTS source_id uuid REFERENCES public.clarify_sources(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS clarify_topic_sets_source ON public.clarify_topic_sets (source_id) WHERE source_id IS NOT NULL;

-- 5. helpers -------------------------------------------------------------------------------------------------------------------------------

-- A name compared as the spec compares it: lowercase, one space between words, no edge spaces.
CREATE OR REPLACE FUNCTION public._clarify_name_norm(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT btrim(regexp_replace(lower(COALESCE(p, '')), '[[:space:]]+', ' ', 'g'));
$function$;
REVOKE ALL ON FUNCTION public._clarify_name_norm(text) FROM PUBLIC, anon, authenticated;

-- Spec section 4, "Clear speaker names":
--   * a name starts a line and is followed by a colon and a space (or the end of the line): letters, spaces, '.', '-', apostrophes; at least 2 letters; at most 4 words and 40 characters;
--     "Speaker 1" style labels are not names; neither is anything holding digits or an '@'
--   * at least two different names, each starting at least two lines
--   * every block of text after the first name starts with a name: a block runs from a name to the next name or blank line, so wrapped lines stay with their speaker; a title above the
--     first name is ignored
--   * the owner is the speaker whose label is the owner's full profile name, or the owner's first name when no other speaker's first word is the same; exactly one such speaker
-- Returns {clear, any_label, blocks:[{n, speaker, text}], speakers:[...], owner_label}. blocks is empty unless clear. `any_label` is the test for "a pasted conversation": any line
-- of the text starts with a name and a colon.
CREATE OR REPLACE FUNCTION public._clarify_parse_speakers(p_text text, p_owner_name text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  -- a letter is anything that is not a space, digit, punctuation or control character: [[:alpha:]] depends on the database locale (under the C locale a non-Latin name would not match), this does not
  c_label constant text := '^[[:space:]]*([^[:space:][:digit:][:punct:][:cntrl:]][^[:digit:][:cntrl:]:@!?,;()"/\\]{0,38}[^[:space:][:digit:][:cntrl:]:@!?,;()"/\\-])[[:space:]]*:([[:space:]].*)?$';
  v_lines   text[] := regexp_split_to_array(replace(replace(COALESCE(p_text, ''), E'\r\n', E'\n'), E'\r', E'\n'), E'\n');
  v_i       integer;
  v_line    text;
  v_m       text[];
  v_name    text;
  v_blocks  jsonb := '[]'::jsonb;
  v_cur_sp  text := NULL;
  v_cur_tx  text := '';
  v_n       integer := 0;
  v_seen    boolean := false;
  v_prev_blank boolean := true;
  v_any     boolean := false;
  v_clear   boolean := true;
  v_speakers text[];
  v_owner   text := public._clarify_name_norm(p_owner_name);
  v_first   text;
  v_hits    text[];
BEGIN
  FOR v_i IN 1 .. COALESCE(array_length(v_lines, 1), 0) LOOP
    v_line := v_lines[v_i];
    v_m := regexp_match(v_line, c_label);
    v_name := NULL;
    IF v_m IS NOT NULL THEN
      v_name := btrim(v_m[1]);
      -- a name: 2+ letters, at most 4 words, not a "Speaker 1" label (digits cannot match the class, so "Speaker 1" fails on its own; a bare "Speaker" is refused here)
      IF char_length(regexp_replace(v_name, '[[:space:][:digit:][:punct:][:cntrl:]’]', '', 'g')) < 2 OR array_length(regexp_split_to_array(v_name, '[[:space:]]+'), 1) > 4
         OR public._clarify_name_norm(v_name) = 'speaker' THEN
        v_name := NULL;
      END IF;
    END IF;
    IF v_name IS NOT NULL THEN
      v_any := true;
      IF v_cur_sp IS NOT NULL THEN
        v_n := v_n + 1;
        v_blocks := v_blocks || jsonb_build_object('n', v_n, 'speaker', v_cur_sp, 'text', btrim(v_cur_tx));
      END IF;
      v_cur_sp := v_name;
      v_cur_tx := COALESCE(btrim(v_m[2]), '');
      v_seen := true;
      v_prev_blank := false;
    ELSIF btrim(v_line) = '' THEN
      v_prev_blank := true;
      IF v_cur_sp IS NOT NULL THEN
        v_n := v_n + 1;
        v_blocks := v_blocks || jsonb_build_object('n', v_n, 'speaker', v_cur_sp, 'text', btrim(v_cur_tx));
        v_cur_sp := NULL;
        v_cur_tx := '';
      END IF;
    ELSE
      IF v_cur_sp IS NOT NULL THEN
        v_cur_tx := v_cur_tx || ' ' || btrim(v_line); -- a wrapped line stays with its speaker
      ELSIF v_seen THEN
        v_clear := false; -- text after the first name that starts with no name
      END IF;
      v_prev_blank := false;
    END IF;
  END LOOP;
  IF v_cur_sp IS NOT NULL THEN
    v_n := v_n + 1;
    v_blocks := v_blocks || jsonb_build_object('n', v_n, 'speaker', v_cur_sp, 'text', btrim(v_cur_tx));
  END IF;
  -- blocks that hold no words at all are not lines
  SELECT COALESCE(jsonb_agg(b ORDER BY (b ->> 'n')::int), '[]'::jsonb) INTO v_blocks FROM jsonb_array_elements(v_blocks) b WHERE btrim(b ->> 'text') <> '';
  SELECT COALESCE(array_agg(DISTINCT public._clarify_name_norm(b ->> 'speaker')), '{}') INTO v_speakers FROM jsonb_array_elements(v_blocks) b;
  IF NOT v_clear OR cardinality(v_speakers) < 2 THEN
    RETURN jsonb_build_object('clear', false, 'any_label', v_any, 'blocks', '[]'::jsonb, 'speakers', to_jsonb(v_speakers), 'owner_label', NULL);
  END IF;
  -- each name starts at least two lines
  IF EXISTS (SELECT 1 FROM unnest(v_speakers) s WHERE (SELECT count(*) FROM jsonb_array_elements(v_blocks) b WHERE public._clarify_name_norm(b ->> 'speaker') = s) < 2) THEN
    RETURN jsonb_build_object('clear', false, 'any_label', v_any, 'blocks', '[]'::jsonb, 'speakers', to_jsonb(v_speakers), 'owner_label', NULL);
  END IF;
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

-- Text with no speaker labels as numbered lines: a paragraph (blank-line separated) is a line, and a paragraph longer than 1,500 characters is cut at sentence ends into pieces of at most
-- 1,000 characters (a piece never exceeds 4,000: the table's limit). Returns [{n, text}].
CREATE OR REPLACE FUNCTION public._clarify_split_text(p_text text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_par  text;
  v_out  jsonb := '[]'::jsonb;
  v_n    integer := 0;
  v_sent text;
  v_buf  text;
BEGIN
  FOR v_par IN SELECT btrim(x) FROM regexp_split_to_table(replace(replace(COALESCE(p_text, ''), E'\r\n', E'\n'), E'\r', E'\n'), E'\n[[:space:]]*\n') x LOOP
    v_par := btrim(regexp_replace(v_par, '[[:space:]]*\n[[:space:]]*', ' ', 'g'));
    CONTINUE WHEN v_par = '';
    IF char_length(v_par) <= 1500 THEN
      v_n := v_n + 1;
      v_out := v_out || jsonb_build_object('n', v_n, 'text', v_par);
    ELSE
      v_buf := '';
      FOR v_sent IN SELECT s[1] FROM regexp_matches(v_par, '([^.!?]*[.!?]+[[:space:]]*|[^.!?]+$)', 'g') s LOOP
        WHILE char_length(v_sent) > 1000 LOOP -- a sentence longer than a piece is cut at the limit
          IF v_buf <> '' THEN
            v_n := v_n + 1; v_out := v_out || jsonb_build_object('n', v_n, 'text', btrim(v_buf)); v_buf := '';
          END IF;
          v_n := v_n + 1; v_out := v_out || jsonb_build_object('n', v_n, 'text', btrim(left(v_sent, 1000)));
          v_sent := substr(v_sent, 1001);
        END LOOP;
        IF char_length(v_buf) + char_length(v_sent) > 1000 AND v_buf <> '' THEN
          v_n := v_n + 1; v_out := v_out || jsonb_build_object('n', v_n, 'text', btrim(v_buf)); v_buf := '';
        END IF;
        v_buf := v_buf || v_sent;
      END LOOP;
      IF btrim(v_buf) <> '' THEN
        v_n := v_n + 1; v_out := v_out || jsonb_build_object('n', v_n, 'text', btrim(v_buf));
      END IF;
    END IF;
  END LOOP;
  -- pieces that came out empty after the cut are dropped and the rest renumbered
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('n', r.rn, 'text', r.t) ORDER BY r.rn)
                     FROM (SELECT (row_number() OVER (ORDER BY (e ->> 'n')::int))::int AS rn, e ->> 'text' AS t FROM jsonb_array_elements(v_out) e WHERE btrim(e ->> 'text') <> '') r), '[]'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_split_text(text) FROM PUBLIC, anon, authenticated;

-- One line of text taken apart: {label, rest} when it starts with a name and a colon, or with a "Speaker 1:" style label; NULL otherwise. Wider than a clear name on purpose: it decides what is
-- REMOVED from text sent to the model and what is never the owner's without a tick.
CREATE OR REPLACE FUNCTION public._clarify_line_label(p_line text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE(
    regexp_match(p_line, '^[[:space:]]*([^[:space:][:digit:][:punct:][:cntrl:]][^[:digit:][:cntrl:]:@!?,;()"/\\]{0,38}[^[:space:][:digit:][:cntrl:]:@!?,;()"/\\-])[[:space:]]*:([[:space:]].*)?$'),
    regexp_match(p_line, '^[[:space:]]*([^[:space:][:digit:][:punct:][:cntrl:]]{2,20}[[:space:]]*#?[[:digit:]]{1,3})[[:space:]]*:([[:space:]].*)?$'))
   WHERE strpos(p_line, ':') > 0;
$function$;
REVOKE ALL ON FUNCTION public._clarify_line_label(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._clarify_has_label(p_text text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT strpos(COALESCE(p_text, ''), ':') > 0
     AND EXISTS (SELECT 1 FROM regexp_split_to_table(p_text, E'\r\n|\r|\n') l WHERE public._clarify_line_label(l) IS NOT NULL);
$function$;
REVOKE ALL ON FUNCTION public._clarify_has_label(text) FROM PUBLIC, anon, authenticated;

-- The same text with the labels at the start of its lines removed.
CREATE OR REPLACE FUNCTION public._clarify_strip_labels(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT string_agg(CASE WHEN public._clarify_line_label(l) IS NULL THEN l ELSE btrim(COALESCE((public._clarify_line_label(l))[2], '')) END, E'\n' ORDER BY o)
    FROM regexp_split_to_table(p_text, E'\r\n|\r|\n') WITH ORDINALITY AS x(l, o);
$function$;
REVOKE ALL ON FUNCTION public._clarify_strip_labels(text) FROM PUBLIC, anon, authenticated;

-- Text without clear names as blocks [{speaker, text}]: a labelled line starts a block and loses its label, a blank line ends one. So two speakers are never one line to tick.
CREATE OR REPLACE FUNCTION public._clarify_label_blocks(p_text text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO ''
AS $function$
DECLARE
  v_line text;
  v_lab  text[];
  v_sp   text;
  v_buf  text := '';
  v_out  jsonb[] := '{}';
BEGIN
  FOR v_line IN SELECT l FROM regexp_split_to_table(COALESCE(p_text, ''), E'\r\n|\r|\n') WITH ORDINALITY AS x(l, o) ORDER BY o LOOP
    v_lab := public._clarify_line_label(v_line);
    IF v_lab IS NOT NULL OR btrim(v_line) = '' THEN
      IF btrim(v_buf) <> '' THEN
        v_out := v_out || jsonb_build_object('speaker', v_sp, 'text', btrim(v_buf));
      END IF;
      v_buf := COALESCE(btrim(v_lab[2]), '');
      v_sp := CASE WHEN v_lab IS NOT NULL THEN public._clarify_name_norm(v_lab[1]) END;
    ELSE
      v_buf := btrim(v_buf || ' ' || btrim(v_line));
    END IF;
  END LOOP;
  IF btrim(v_buf) <> '' THEN
    v_out := v_out || jsonb_build_object('speaker', v_sp, 'text', btrim(v_buf));
  END IF;
  RETURN to_jsonb(v_out);
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_label_blocks(text) FROM PUBLIC, anon, authenticated;

-- Make a source and its lines (SECURITY DEFINER, internal): the text is cut at 200,000 characters, a labelled text with clear names becomes one line per block (labels removed from the
-- text, kept in the speaker column), anything else becomes paragraph lines. Returns the source id, or NULL when the text holds no words.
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
  v_mode   text;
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
    v_blocks := (SELECT jsonb_agg(jsonb_build_object('text', b ->> 'text', 'speaker', public._clarify_name_norm(b ->> 'speaker')) ORDER BY (b ->> 'n')::int)
                   FROM jsonb_array_elements(v_parse -> 'blocks') b);
    v_label := v_parse ->> 'owner_label';
    v_mode := CASE WHEN v_label IS NOT NULL THEN 'owner_named' ELSE 'tick' END;
    v_speakers := ARRAY(SELECT jsonb_array_elements_text(v_parse -> 'speakers'));
  ELSE
    v_blocks := public._clarify_label_blocks(v_text);
    v_mode := 'tick';
    v_speakers := '{}';
  END IF;
  -- every block is cut into lines that fit the table, so a long block loses nothing
  v_lines := (SELECT jsonb_agg(jsonb_build_object('n', r.rn, 'text', r.t, 'speaker', r.sp) ORDER BY r.rn)
                FROM (SELECT row_number() OVER (ORDER BY x.o, (e ->> 'n')::int) AS rn, e ->> 'text' AS t, x.b ->> 'speaker' AS sp
                        FROM jsonb_array_elements(v_blocks) WITH ORDINALITY AS x(b, o), LATERAL jsonb_array_elements(public._clarify_split_text(x.b ->> 'text')) e) r);
  IF v_lines IS NULL OR jsonb_array_length(v_lines) = 0 THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.clarify_sources (owner_id, thread_root_id, kind, name, chars_total, chars_kept, cut, mode, owner_label, speakers, message_id, text_hash)
  VALUES (p_owner, p_root, p_kind, left(p_name, 200), v_total, char_length(v_text), COALESCE(p_cut, false) OR v_total > char_length(v_text), v_mode, v_label, v_speakers,
          p_message, CASE WHEN p_message IS NOT NULL THEN md5(COALESCE(p_text, '')) END)
  RETURNING id INTO v_id;
  INSERT INTO public.clarify_source_lines (source_id, owner_id, n, speaker, text)
  SELECT v_id, p_owner, (l ->> 'n')::int, l ->> 'speaker', l ->> 'text' FROM jsonb_array_elements(v_lines) l;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_source_make(uuid, uuid, text, text, text, boolean, integer, uuid) FROM PUBLIC, anon, authenticated;

-- The whole text of one of the owner's messages: the posted row holds at most 4,000 characters; the draft it started keeps all of them (reply_text) and is what a run reads.
CREATE OR REPLACE FUNCTION public._clarify_full_text(x public.chat_messages, p_owner uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT COALESCE((SELECT b.reply_text FROM public.clarify_drafts b
                    WHERE x.author_id = p_owner AND x.thread_root_id IS NOT NULL AND b.owner_id = p_owner AND b.thread_root_id = x.thread_root_id AND b.source_message_id = x.id
                      AND b.reply_text IS NOT NULL AND btrim(left(b.reply_text, 4000)) = btrim(x.body) ORDER BY b.created_at LIMIT 1),
                  public._clarify_row_text(x));
$function$;
REVOKE ALL ON FUNCTION public._clarify_full_text(public.chat_messages, uuid) FROM PUBLIC, anon, authenticated;

-- The source a pasted conversation is kept in, made once per message and thread (made again when the message was edited). NULL when the message is not a labelled text of the owner's own.
CREATE OR REPLACE FUNCTION public._clarify_paste_source(x public.chat_messages, p_owner uuid, p_root uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_text text;
  v_id   uuid;
BEGIN
  IF x.kind IS DISTINCT FROM 'message' OR x.author_id IS DISTINCT FROM p_owner OR x.deleted_at IS NOT NULL OR x.forwarded_from_message_id IS NOT NULL OR x.attachment_id IS NOT NULL
     OR x.is_transcription OR x.system_kind IS NOT NULL THEN
    RETURN NULL;
  END IF;
  v_text := public._clarify_full_text(x, p_owner);
  IF NOT public._clarify_has_label(v_text) THEN
    RETURN NULL;
  END IF;
  SELECT s.id INTO v_id FROM public.clarify_sources s
   WHERE s.message_id = x.id AND s.thread_root_id = p_root AND s.owner_id = p_owner AND s.text_hash = md5(v_text) AND s.expires_at > now() ORDER BY s.created_at DESC LIMIT 1;
  IF v_id IS NULL THEN
    v_id := public._clarify_source_make(p_owner, p_root, 'paste', NULL, v_text, false, NULL, x.id);
  END IF;
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public._clarify_paste_source(public.chat_messages, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Rows [{id, text}] ready for the model, with every pasted conversation of the owner's replaced, in place, by its split lines without labels. Other rows go through unchanged.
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
    IF strpos(v_el ->> 'text', ':') > 0 THEN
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


-- Whether a chat message is one of the owner's own lines (spec section 4): the owner typed or spoke it. Never a forward, a card, an agent reply, a transcribed recording line or
-- anything inside a Clarify or canvas-draft thread of someone else's making; the owner's own reply inside a Mirror Clarify thread counts (it is how they answer).
CREATE OR REPLACE FUNCTION public._clarify_owner_line_ok(x public.chat_messages, p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO ''
AS $function$
  SELECT x.kind = 'message' AND x.author_id = p_owner AND x.deleted_at IS NULL AND x.forwarded_from_message_id IS NULL AND x.attachment_id IS NULL
     AND x.context_conversation_id IS NULL AND x.system_kind IS NULL AND x.is_transcription = false
     AND public._clarify_row_text(x) IS NOT NULL
     AND NOT public._clarify_has_label(public._clarify_row_text(x)); -- a pasted conversation is never one line of the owner's: its split lines are
$function$;
REVOKE ALL ON FUNCTION public._clarify_owner_line_ok(public.chat_messages, uuid) FROM PUBLIC, anon, authenticated;

-- The row ids a run named as holding a reason, kept only where they may ever become the owner's: the owner's own chat lines, and lines of the owner's own live file or pasted conversation
-- (whether a source line may be USED is decided later: the named speaker's lines, or a tick). Everyone else's rows are dropped here. At most 8.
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
     GROUP BY u.id ORDER BY min(u.o) LIMIT 8) q;
$function$;
REVOKE ALL ON FUNCTION public._clarify_reason_rows(uuid[], uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Whether the caller may read a point: public, their own, or a live card of it in a chat they can read (the same reading the shared-card story path uses).
CREATE OR REPLACE FUNCTION public._clarify_can_read_point(p_point uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT p_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.points p
     WHERE p.id = p_point
       AND (p.visibility = 'public'::public.content_visibility
            OR p.first_validator_id = p_uid
            OR EXISTS (SELECT 1 FROM public.point_chat_shares s JOIN public.chat_messages m ON m.id = s.message_id
                        WHERE s.point_id = p.id AND m.deleted_at IS NULL AND m.attachment_kind = 'point' AND m.attachment_id = s.point_id
                          AND m.created_at >= COALESCE(public._chat_access_since(m.conversation_id, p_uid), 'infinity'::timestamptz))));
$function$;
REVOKE ALL ON FUNCTION public._clarify_can_read_point(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The #tags a story text holds, by the rule points use (clarify_draft_edit, P1660/P1722): links are masked first, system tags and canvas tags never count.
CREATE OR REPLACE FUNCTION public._clarify_hashtags(p_text text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $function$
  SELECT COALESCE(array_agg(DISTINCT lower(m[2]) ORDER BY lower(m[2])), '{}')
    FROM regexp_matches(
           CASE WHEN COALESCE(p_text, '') ~ ('[' || chr(57344) || chr(57345) || ']') THEN COALESCE(p_text, '')
                ELSE regexp_replace(COALESCE(p_text, ''), '\y(https?://[^[:space:]<>"'']+|www\.[^[:space:]<>"'']+)|\]\([^)\n]*\)', chr(57344) || chr(57345), 'gi') END,
           '(^|[^\w#/])#(\w+)(?!\w|\.\w|[/#])', 'g') AS m
   WHERE lower(m[2]) !~ '^(st|v)[0-9]+$' AND lower(m[2]) NOT IN ('understanding', 'misunderstanding') AND lower(m[2]) !~ '^canvas[_:]';
$function$;
REVOKE ALL ON FUNCTION public._clarify_hashtags(text) FROM PUBLIC, anon, authenticated;
