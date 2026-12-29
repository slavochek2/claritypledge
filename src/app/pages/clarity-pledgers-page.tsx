/**
 * @file clarity-pledgers-page.tsx
 * @description This page displays a gallery of all the users who have signed the Clarity Pledge and have been verified.
 * It's a public-facing page that showcases the pledgers.
 * It fetches the profiles from the database and displays them in a grid,
 * allowing visitors to see who has taken the pledge and view their profiles.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useCallback, useEffect, useState, useRef } from "react";
import { getVerifiedProfilesPage, PLEDGERS_PAGE_SIZE, type Profile } from "@/app/data/api";
import { Button } from "@/components/ui/button";
import { SEO } from "@/app/components/seo";
import { UsersIcon } from "lucide-react";
import { PledgersSkeleton } from "@/app/pages/pledgers-skeleton";
import { SectionWait } from "@/components/ui/section-wait";
import { PledgerGrid } from "@/app/components/social/pledger-grid";
import { analytics } from "@/lib/mixpanel";
import { DualCTA } from "@/app/components/landing/dual-cta";

export function ClarityPledgersPage() {
  useLanguage();
  const [verifiedProfiles, setVerifiedProfiles] = useState<Profile[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  // P1586: a failed first read is unknown, not "no pledgers": it shows Retry, never the empty grid.
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const hasTrackedPageView = useRef(false);
  // P1586: bumped by the section wait's Retry; the first-page read below runs again.
  const [attempt, setAttempt] = useState(0);

  // P1229: one page at a time (PLEDGERS_PAGE_SIZE); "Show more" appends the next page.
  useEffect(() => {
    // A stalled first read can answer after Retry; only the latest read may write.
    let cancelled = false;
    const fetchProfiles = async () => {
      setLoading(true);
      setFailed(false);
      try {
        const { profiles, total } = await getVerifiedProfilesPage(0);
        if (cancelled) return;
        setVerifiedProfiles(profiles);
        setTotalCount(total);

        // Track page view once profiles are loaded
        if (!hasTrackedPageView.current) {
          hasTrackedPageView.current = true;
          analytics.track('pledgers_page_viewed', {
            pledger_count: total,
          });
        }
      } catch (error) {
        console.error("Failed to fetch verified profiles", error);
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchProfiles();
    return () => { cancelled = true; };
  }, [attempt]);

  const hasMore = verifiedProfiles.length < totalCount;

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const { profiles, total } = await getVerifiedProfilesPage(verifiedProfiles.length);
      // P1229 review: getVerifiedProfilesPage never throws — it logs and returns its
      // {profiles: [], total: 0} sentinel on any RPC error, so the catch below cannot see
      // a failure. loadMore only runs while hasMore is true, i.e. we already hold rows and
      // a positive totalCount, so a zero total here is never the real answer; it is the
      // sentinel. Writing it into totalCount would make hasMore false permanently and
      // truncate the list at the current page with no error and no way back.
      if (total === 0 && profiles.length === 0) {
        console.error("Failed to fetch more verified profiles: empty page from RPC");
        return;
      }
      // Dedupe on id: a pledger verified between two page loads shifts the offsets.
      setVerifiedProfiles((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...profiles.filter((p) => !seen.has(p.id))];
      });
      setTotalCount(total);
    } catch (error) {
      console.error("Failed to fetch more verified profiles", error);
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, verifiedProfiles.length]);

  return (
    <div className="min-h-screen py-12 px-4">
      <SEO
        title={t`Clarity Champions`}
        description={t`Meet the professionals who have committed to clear, honest communication. Browse the ClarityPledge community.`}
        url="/pledgers"
      />
      <div className="container mx-auto max-w-7xl">
        {/* Header */}
        <div className="text-center mb-12">
          <h1 className="text-3xl sm:text-4xl font-bold">
            <Trans>Clarity Pledgers</Trans>
          </h1>
        </div>


        {/* Pledgers Grid */}
        {loading || failed ? (
          <SectionWait failed={failed} onRetry={() => setAttempt((n) => n + 1)}>
            <PledgersSkeleton />
          </SectionWait>
        ) : verifiedProfiles.length > 0 ? (
          <>
            <PledgerGrid
              totalCount={totalCount}
              items={verifiedProfiles.map((profile) => ({
                id: profile.id,
                slug: profile.slug,
                name: profile.name,
                role: profile.role,
                reason: profile.reason,
                signedAt: profile.signedAt,
                avatarColor: profile.avatarColor,
                avatarUrl: profile.avatarUrl,
              }))}
            />
            {/* P1229: desktop pagination. Mobile keeps its 20-card carousel cap. */}
            {hasMore && (
              <div className="hidden md:flex flex-col items-center gap-2 mt-8">
                <p className="text-sm text-muted-foreground">
                  <Trans>Showing {verifiedProfiles.length} of {totalCount} pledgers</Trans>
                </p>
                <Button
                  variant="outline"
                  onClick={loadMore}
                  disabled={loadingMore}
                  aria-label={t`Show ${Math.min(PLEDGERS_PAGE_SIZE, totalCount - verifiedProfiles.length)} more pledgers`}
                >
                  {loadingMore ? t`Loading…` : t`Show more`}
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="text-center py-16">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted mb-4">
              <UsersIcon className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="text-xl font-semibold mb-2">
              <Trans>No Verified Pledgers Yet</Trans>
            </h3>
            <p className="text-muted-foreground">
              <Trans>Be the first to sign the pledge and verify your commitment!</Trans>
            </p>
          </div>
        )}

        {/* CTA Section */}
        {!loading && !failed && (
          <div className="text-center mt-20">
            <h2 className="text-3xl font-bold mb-4"><Trans>Ready to Commit?</Trans></h2>
            <p className="text-xl text-muted-foreground mb-8 max-w-2xl mx-auto">
              <Trans>Make your public commitment to clear communication.</Trans>
            </p>
            <DualCTA reversed={true} />
          </div>
        )}
      </div>
    </div>
  );
}
