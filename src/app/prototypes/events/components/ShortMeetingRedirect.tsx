import { Trans } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { supabase } from '@/lib/supabase';

const SHORT_CODE_RE = /^[0-9a-f]{8}$/i;

export function ShortMeetingRedirect() {
  // Mounted at `/m/:code` (P1748 shares `/m/` with meeting links; MeetingLinkPage routes 8 hex digits here).
  const { code } = useParams<{ code: string }>();
  const normalized = code?.toLowerCase() ?? '';
  const validCode = SHORT_CODE_RE.test(normalized);

  const [slug, setSlug] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(!validCode);

  useEffect(() => {
    if (!validCode) {
      setNotFound(true);
      return;
    }

    let cancelled = false;
    setSlug(null);
    setNotFound(false);

    (async () => {
      const { data, error } = await supabase
        .from('events')
        .select('slug')
        .gte('id', `${normalized}-0000-0000-0000-000000000000`)
        .lte('id', `${normalized}-ffff-ffff-ffff-ffffffffffff`)
        .limit(1)
        .maybeSingle();

      if (cancelled) return;
      if (error || !data?.slug) {
        setNotFound(true);
      } else {
        setSlug(data.slug);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [normalized, validCode]);

  if (slug) {
    return <Navigate to={`/events/${slug}/room`} replace />;
  }

  if (notFound) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-6">
        <div className="max-w-sm w-full text-center space-y-4">
          <h1 className="text-xl font-semibold text-foreground"><Trans>Meeting not found</Trans></h1>
          <p className="text-sm text-muted-foreground">
            <Trans>This meeting link is invalid or the event is no longer available.</Trans>
          </p>
          <Link
            to="/events"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            <Trans>Browse events</Trans>
          </Link>
        </div>
      </div>
    );
  }

  return <ClarityPageLoader />;
}
