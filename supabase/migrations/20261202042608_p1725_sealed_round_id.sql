-- client-safe: P1725 redesign fix — adds round_id FK column + index to call_listening_sealed_ratings so lg_start_round and universal sealed-row purges key directly on round_id cleanly.
-- diffed against: 20261202040544_p1725_listening_game_redesign.sql

ALTER TABLE public.call_listening_sealed_ratings
  ADD COLUMN IF NOT EXISTS round_id uuid REFERENCES public.call_listening_rounds(id) ON DELETE CASCADE;

UPDATE public.call_listening_sealed_ratings s
   SET round_id = c.round_id
  FROM public.call_listening_checks c
 WHERE s.check_id = c.id
   AND s.round_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_lg_sealed_round_id
  ON public.call_listening_sealed_ratings (round_id);
