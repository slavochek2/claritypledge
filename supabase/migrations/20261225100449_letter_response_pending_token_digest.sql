-- P1923: the SHA-256 (hex) of the one-time token in the email that went out with this stored response.
-- confirm-letter-response saves the response only for a caller who holds that token.
-- NULL only on rows stored before this column existed; they expire within a day.
-- The table stays service-role only (20260412000002), so no grant or policy changes.
ALTER TABLE public.letter_response_pending
  ADD COLUMN IF NOT EXISTS emailed_token_digest text;

COMMENT ON COLUMN public.letter_response_pending.emailed_token_digest IS
  'P1923: SHA-256 hex of the emailed one-time token; the token itself is never stored.';
