/**
 * Pricing page (P1794): three plans — Free, Subscription, Custom offer.
 * Wrapped in ClarityLandingLayout at the route (App.tsx). The older Champions offer page
 * lives on at /tree/pricing-champions-program.
 */
import { SEO } from "@/app/components/seo";
import { PlansSection } from "@/app/components/landing/plans-section";

export function PricingPage() {
  return (
    <div className="bg-background text-foreground">
      <SEO
        title="Pricing"
        url="/pricing"
        description="Free for one-on-ones. $29 a month to host groups and events."
      />
      <header className="px-4 pt-20 pb-10 text-center lg:pt-24">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Pricing</h1>
      </header>
      <PlansSection />
    </div>
  );
}

export default PricingPage;
