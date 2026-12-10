import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";

/**
 * P1819 (founder): /roundtable opens the next high-stakes meeting roundtable, so one link can be
 * promoted while the series grows. "Roundtable" = an upcoming event with the meeting kinds shown.
 * No upcoming one: the events list. Only the founder's own events qualify: the flag is host-editable,
 * so without the host filter any host could take over this promoted link.
 */
const ROUNDTABLE_HOST_SLUG = "slava";

async function findRoundtableSlug(since: string): Promise<string | null> {
  const { data: host, error: hostError } = await supabase.from("profiles").select("id").eq("slug", ROUNDTABLE_HOST_SLUG).maybeSingle();
  if (hostError || !host) return null;
  const { data, error } = await supabase
    .from("events")
    .select("slug")
    .eq("host_id", host.id)
    .eq("shows_meeting_kinds", true)
    .eq("is_hidden", false)
    .eq("status", "upcoming")
    .gte("datetime", since)
    .order("datetime", { ascending: true })
    .limit(1);
  return !error && data?.[0]?.slug ? data[0].slug : null;
}
export function RoundtableRedirect() {
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // Started within the last 3 hours still counts, so the link works during the session.
    const since = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    void findRoundtableSlug(since).then((slug) => {
      if (alive) setTarget(slug ? `/events/${slug}` : "/events");
    });
    return () => { alive = false; };
  }, []);

  if (target) return <Navigate to={target} replace />;
  return <ClarityPageLoader />;
}
