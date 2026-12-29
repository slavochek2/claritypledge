/**
 * Pricing page (P1794): three plans (Free, Premium, Guided start), with Custom below them.
 * Wrapped in ClarityLandingLayout at the route (App.tsx). The older Champions offer page
 * lives on at /tree/pricing-champions-program.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { SEO } from "@/app/components/seo";
import { PlansSection } from "@/app/components/landing/plans-section";
import { StoreAppPlanLine } from "@/app/components/plans/StoreAppPlanLine";
import { STORE_APP_PLAN_LINE } from "../../../supabase/functions/_shared/store-app-plan-line.ts";
import { isStoreApp } from "@/lib/store-app";

export function PricingPage() {
  useLanguage();
  // P1738 D7, P1899: the Android store app shows no membership offer, only where plans are managed.
  if (isStoreApp()) {
    return (
      <div className="bg-background px-4 pt-20 pb-10 text-center text-foreground">
        <SEO title={t`Pricing`} url="/pricing" description={STORE_APP_PLAN_LINE} />
        <h1 className="text-3xl font-bold tracking-tight"><Trans>Pricing</Trans></h1>
        <StoreAppPlanLine className="mx-auto mt-4 max-w-md text-balance text-lg text-muted-foreground" />
      </div>
    );
  }
  return (
    <div className="bg-background text-foreground">
      <SEO
        title={t`Pricing`}
        url="/pricing"
        description={t`Guided start: $600 a month with the founder as your guide, paid upfront for 3 months. Free for one-on-one calls. Premium: $83 per host a month, billed annually, for group calls and video recording.`}
      />
      <header className="px-4 pt-20 pb-10 text-center lg:pt-24">
        <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl"><Trans>Keep your <span className="text-blue-600">high-stakes meetings</span> from getting stuck</Trans></h1>
        <p className="mt-4 text-balance text-lg text-muted-foreground"><Trans>Reveal gaps in understanding before they turn into rework, mistakes or mistrust.</Trans></p>
      </header>
      <PlansSection />
    </div>
  );
}

export default PricingPage;
