-- P1746: Read-only backfill preview for existing events.
-- Classifies existing events by online location patterns for founder review before any UPDATE.
-- No rows are modified by this script.

SELECT
  id,
  slug,
  title,
  datetime,
  status,
  location,
  meeting_mode AS current_meeting_mode,
  CASE
    WHEN location ~* '(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|around\.co|bluejeans\.com|gotomeeting\.com|jitsi|discord\.gg|discord\.com)'
      OR location ~* '(^|[^a-z])(online|virtual|remote|zoom|google meet|meet\.google|ms teams|discord)([^a-z]|$)'
      THEN 'online_external'
    ELSE 'in_person'
  END AS suggested_meeting_mode
FROM public.events
ORDER BY datetime DESC;
