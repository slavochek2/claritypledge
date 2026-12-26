-- P1930: the phones Google no longer knows, dropped with one request after a run of message pushes, as web_push_drop does for
-- browsers (metered-services rule 1). chat_call_push_drop stays for calls, which reach one person's phones.
--
-- new function
-- client-safe: the function is new and only the server calls it; the REVOKE closes it to signed-in people from the start.

CREATE OR REPLACE FUNCTION public.message_push_drop_phones(p_tokens text[])
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.push_registrations r WHERE r.kind = 'fcm' AND r.token = ANY (p_tokens);
$$;
REVOKE ALL ON FUNCTION public.message_push_drop_phones(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.message_push_drop_phones(text[]) TO service_role;

NOTIFY pgrst, 'reload schema';
