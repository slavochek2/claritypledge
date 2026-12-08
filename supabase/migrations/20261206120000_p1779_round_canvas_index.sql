-- P1779 review round 2: index the round-to-canvas link by canvas, so deleting a canvas (ON DELETE SET NULL) finds its
-- rounds without scanning the table.
-- client-safe: an index only.
-- new function: none (no function is defined here).
CREATE INDEX IF NOT EXISTS call_listening_round_canvases_canvas_id_idx
  ON public.call_listening_round_canvases (canvas_id) WHERE canvas_id IS NOT NULL;
