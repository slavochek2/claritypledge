/**
 * @file sign-pledge-page.tsx
 * @description This page is where new users officially sign the Clarity Pledge.
 * It contains a form that collects the user's name, email, and other optional information.
 * This is the primary conversion point for the entire application.
 * After the user submits the form, it triggers the authentication flow (sending a magic link)
 * and shows a success message, instructing them to check their email to verify their pledge.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { plural, t } from "@lingui/core/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { SignPledgeForm } from "@/app/components/pledge/sign-pledge-form";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useState, useEffect, useRef } from "react";
import { getFeaturedProfiles, getVerifiedProfileCount, AVATAR_ROW_LIMIT_MOBILE, AVATAR_ROW_LIMIT_DESKTOP } from "@/app/data/api";
import type { ProfileSummary, PersonRef } from "@/app/types";
import { analytics } from "@/lib/mixpanel";
import { SEO } from "@/app/components/seo";
import { PersonAvatar } from "@/components/ui/person-avatar";

export function SignPledgePage() {
  useLanguage();
  const navigate = useNavigate();
  const [champions, setChampions] = useState<ProfileSummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [socialProofLoaded, setSocialProofLoaded] = useState(false);
  const hasTrackedPageView = useRef(false);

  // Track page view once social proof is loaded (to include pledger_count)
  useEffect(() => {
    if (socialProofLoaded && !hasTrackedPageView.current) {
      hasTrackedPageView.current = true;
      analytics.track('sign_pledge_page_viewed', {
        pledger_count: totalCount,
      });
    }
  }, [socialProofLoaded, totalCount]);

  // If user has a recent pending verification (within last hour), redirect to confirmation
  // This prevents stale entries from previous sessions from trapping users
  useEffect(() => {
    const pendingEmail = sessionStorage.getItem('pendingVerificationEmail');
    if (pendingEmail) {
      navigate(`/sign-pledge/confirm?email=${encodeURIComponent(pendingEmail)}`, { replace: true });
    }
  }, [navigate]);

  // Fetch social proof data
  useEffect(() => {
    async function loadSocialProof() {
      try {
        const [profiles, count] = await Promise.all([
          getFeaturedProfiles(),
          getVerifiedProfileCount()
        ]);
        setChampions(profiles);
        setTotalCount(count);
      } catch (error) {
        console.error('Failed to load social proof:', error);
        // Fail gracefully - social proof is non-critical
      } finally {
        setSocialProofLoaded(true);
      }
    }
    loadSocialProof();
  }, []);

  const handleSuccess = () => {
    // Get email from session storage (set by usePledgeForm/createProfile)
    const pendingEmail = sessionStorage.getItem('pendingVerificationEmail');

    // Check if this is a returning user
    const returningUserInfo = localStorage.getItem('returningUserInfo');

    if (returningUserInfo) {
      try {
        const { name } = JSON.parse(returningUserInfo);
        toast.success(t`Welcome back, ${name}! Link sent.`);
        localStorage.removeItem('returningUserInfo');
      } catch {
        toast.success(t`Welcome back! Link sent.`);
      }
    } else {
      toast.success(t`Pledge signed! Check your email.`);
    }

    // Redirect to confirmation page with email as query param
    const emailParam = pendingEmail ? encodeURIComponent(pendingEmail) : '';
    navigate(`/sign-pledge/confirm?email=${emailParam}`);
  };

  return (
    <>
      <SEO
        title={t`Sign the Pledge`}
        description={t`Make your public commitment to clear communication. Sign the Clarity Pledge and receive your shareable certificate.`}
        url="/sign-pledge"
      />
      <div className="container mx-auto px-4 py-8 md:py-12 max-w-3xl">
      <div className="mb-8 text-center">
        <h1 className="text-3xl md:text-4xl font-serif font-bold mb-4"><Trans>Take the Pledge</Trans></h1>

        {/* Social Proof - Compact Avatar Row */}
        {!socialProofLoaded ? (
          // Skeleton placeholder - prevents layout shift
          <div className="flex flex-col items-center gap-3 mb-4" aria-hidden="true">
            <div className="flex items-center -space-x-2">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="w-8 h-8 rounded-full border-2 border-white" />
              ))}
            </div>
            <Skeleton className="h-4 w-48" />
          </div>
        ) : totalCount > 0 && champions.length > 0 ? (
          <div className="flex flex-col items-center gap-3 mb-4 animate-in fade-in duration-300">
            {/* Mobile: Show limited avatars */}
            <div className="flex items-center -space-x-2 sm:hidden" role="group" aria-label={t`Recent pledgers`}>
              {champions.slice(0, AVATAR_ROW_LIMIT_MOBILE).map((champion) => {
                if (!champion?.id || !champion?.name) return null;
                return (
                  <PersonAvatar
                    key={champion.id}
                    person={{
                      name: champion.name,
                      slug: champion.slug,
                      avatarColor: champion.avatarColor,
                      avatarUrl: champion.avatarUrl,
                      hasPledged: true, // Featured profiles are verified pledgers
                    } satisfies PersonRef}
                    size="sm"
                    className="w-8 h-8 border-2 border-white/80"
                  />
                );
              })}
              {totalCount > AVATAR_ROW_LIMIT_MOBILE && (
                <div
                  className="relative z-10 h-8 min-w-[2rem] px-2 rounded-full border-2 border-white/80 bg-slate-300 flex items-center justify-center text-xs font-medium text-slate-600 whitespace-nowrap"
                  aria-label={t`${totalCount - AVATAR_ROW_LIMIT_MOBILE} more pledgers`}
                >
                  +{totalCount - AVATAR_ROW_LIMIT_MOBILE}
                </div>
              )}
            </div>
            {/* Desktop: Show more avatars */}
            <div className="hidden sm:flex items-center -space-x-2" role="group" aria-label={t`Recent pledgers`}>
              {champions.slice(0, AVATAR_ROW_LIMIT_DESKTOP).map((champion) => {
                if (!champion?.id || !champion?.name) return null;
                return (
                  <PersonAvatar
                    key={champion.id}
                    person={{
                      name: champion.name,
                      slug: champion.slug,
                      avatarColor: champion.avatarColor,
                      avatarUrl: champion.avatarUrl,
                      hasPledged: true, // Featured profiles are verified pledgers
                    } satisfies PersonRef}
                    size="sm"
                    className="w-8 h-8 border-2 border-white/80"
                  />
                );
              })}
              {totalCount > AVATAR_ROW_LIMIT_DESKTOP && (
                <div
                  className="relative z-10 h-8 min-w-[2rem] px-2 rounded-full border-2 border-white/80 bg-slate-300 flex items-center justify-center text-xs font-medium text-slate-600 whitespace-nowrap"
                  aria-label={t`${totalCount - AVATAR_ROW_LIMIT_DESKTOP} more pledgers`}
                >
                  +{totalCount - AVATAR_ROW_LIMIT_DESKTOP}
                </div>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {plural(totalCount, { one: "Join # pledger who've taken the pledge", other: "Join # pledgers who've taken the pledge" })}
            </p>
          </div>
        ) : null}
      </div>
      <SignPledgeForm
        onSuccess={handleSuccess}
        onSwitchToLogin={() => navigate('/login')}
      />
      </div>
    </>
  );
}

