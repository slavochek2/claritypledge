import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";

/**
 * P1819 (founder): /roundtable opens the next high-stakes meeting roundtable, so one link can be
 * promoted while the series grows. "Roundtable" = an upcoming event with the meeting kinds shown.
 * No upcoming one: the events list.
 */
export function RoundtableRedirect() {
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // Started within the last 3 hours still counts, so the link works during the session.
    const since = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    supabase
      .from("events")
      .select("slug")
      .eq("shows_meeting_kinds", true)
      .eq("status", "upcoming")
      .gte("datetime", since)
      .order("datetime", { ascending: true })
      .limit(1)
      .then(({ data, error }) => {
        if (!alive) return;
        const slug = !error && data?.[0]?.slug;
        setTarget(slug ? `/events/${slug}` : "/events");
      });
    return () => { alive = false; };
  }, []);

  if (target) return <Navigate to={target} replace />;
  return <ClarityPageLoader />;
}
