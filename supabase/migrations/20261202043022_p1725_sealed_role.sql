-- client-safe: P1725 redesign fix — adds role column to call_listening_sealed_ratings matching lg_start_round and lg_submit_rating.
-- diffed against: 20261202040544_p1725_listening_game_redesign.sql

ALTER TABLE public.call_listening_sealed_ratings
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'speaker' CHECK (role IN ('speaker', 'listener'));
