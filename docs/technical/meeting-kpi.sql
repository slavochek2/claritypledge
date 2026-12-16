-- P1852: meetings hosted by someone other than the founder that another person joined for 5+ minutes, per week.
-- Read-only. Run:  python3 scripts/supabase-readonly-sql.py --env prod < docs/technical/meeting-kpi.sql
-- Proof that it counts correctly (rolled back on TEST):  scripts/test-p1852-meeting-kpi.sh
--
-- One row per ISO week (starts Monday, UTC) that has at least one; a week with none has no row.
--   meetings = distinct circle chats, each counted once a week however many calls it had.
--   Host     = the chat's creator, left out when an admin (profiles.is_admin) or a demo account (demo_accounts).
--   Week     = the week the call started in, so one call is never counted in two weeks.
--   Joined   = someone who is not the creator was in the call together with another person for 5 minutes or more, on one
--              connection each, as seen by the minute sweep. A guest waiting alone for an absent host does not count.
--              last_seen is the last confirmed minute, so a stay just over 5 minutes can be missed, never invented.
--              A dropped connection starts a new one: 3 + 3 minutes does not count.
-- Limits:
--   * Ended calls are deleted after 35 days, so this covers the current window only. Note the number down weekly;
--     the oldest week shown is usually partial.
--   * Circle chats include New group chats (P1800): no column tells a group from a meeting, so a call in a group
--     counts too.
SELECT date_trunc('week', k.started_at AT TIME ZONE 'UTC')::date AS week_starting,
       count(DISTINCT c.id) AS meetings,
       count(DISTINCT c.created_by) AS hosts
  FROM public.chat_call_seen s
  JOIN public.chat_call_seen o ON o.call_id = s.call_id AND o.user_id <> s.user_id
  JOIN public.chat_calls k ON k.id = s.call_id
  JOIN public.chat_conversations c ON c.id = k.conversation_id
  JOIN public.profiles host ON host.id = c.created_by
 WHERE c.kind = 'circle'
   AND NOT COALESCE(host.is_admin, false)
   AND NOT EXISTS (SELECT 1 FROM public.demo_accounts d WHERE d.user_id = c.created_by)
   AND s.user_id <> c.created_by
   AND LEAST(s.last_seen, o.last_seen) - GREATEST(s.joined_at, o.joined_at) >= interval '5 minutes'
 GROUP BY 1
 ORDER BY 1 DESC
