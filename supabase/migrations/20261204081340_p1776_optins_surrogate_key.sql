-- P1776 review fixes for 20261204060808_p1776_listening_game_in_chat_calls.sql.
-- diffed against: 20261204060808_p1776_listening_game_in_chat_calls.sql (_lg_chat_game_on: only IMMUTABLE -> STABLE; body unchanged)
-- client-safe: no client reads or writes the primary key of chat_listening_optins; lg_set_chat_optin keeps its
--   ON CONFLICT (conversation_id, user_id) target, now a UNIQUE constraint.
--
-- 1. SURROGATE KEY. Realtime does not apply RLS to a DELETE and sends the removed row's primary key to every
--    subscriber (P1512 notes, P1652). chat_listening_optins rows are deleted by cascade (a chat deleted, an
--    account erased), and a (conversation_id, user_id) key would leak who is in which dm. The key becomes a
--    generated id; (conversation_id, user_id) stays unique. REPLICA IDENTITY stays DEFAULT.
-- 2. The server switch _lg_chat_game_on() is STABLE, not IMMUTABLE: it exists to be replaced (rollback), and
--    IMMUTABLE promises the planner it never changes.
-- Note: the baseline bodies of the redefined round functions are the latest P1725 ones
--   (20261202060207_p1725_p952_guard_strings for lg_start_round, 20261202072744_p1725_freshness_hardening for
--   lg_accept_round and lg_submit_rating, 20261202080849_p1725_r8_polish for lg_update_slider).

ALTER TABLE public.chat_listening_optins ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.chat_listening_optins DROP CONSTRAINT IF EXISTS chat_listening_optins_pkey;
ALTER TABLE public.chat_listening_optins ADD CONSTRAINT chat_listening_optins_pkey PRIMARY KEY (id);
ALTER TABLE public.chat_listening_optins
  ADD CONSTRAINT chat_listening_optins_conversation_user_key UNIQUE (conversation_id, user_id);

CREATE OR REPLACE FUNCTION public._lg_chat_game_on()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT true;
$function$;
REVOKE ALL ON FUNCTION public._lg_chat_game_on() FROM PUBLIC, anon, authenticated;
