/**
 * Pricing page (P1794): three plans (Free, Premium, Guided start), with Custom below them.
 * Wrapped in ClarityLandingLayout at the route (App.tsx). The older Champions offer page
 * lives on at /tree/pricing-champions-program.
 */
import { SEO } from "@/app/components/seo";
import { PlansSection } from "@/app/components/landing/plans-section";
import { Navigate } from "react-router-dom";
import { isStoreApp } from "@/lib/store-app";

export function PricingPage() {
  // P1738 D7: the Android store app shows no membership offer; a /pricing link opens its home page.
  if (isStoreApp()) return <Navigate to="/" replace />;
  return (
    <div className="bg-background text-foreground">
      <SEO
        title="Pricing"
        url="/pricing"
        description="Guided start: $600 a month with the founder as your guide, paid upfront for 3 months. Free for one-on-one calls. Premium: $83 per host a month, billed annually, for group calls and video recording."
      />
      <header className="px-4 pt-20 pb-10 text-center lg:pt-24">
        <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">Keep your <span className="text-blue-600">high-stakes meetings</span> from getting stuck</h1>
        <p className="mt-4 text-balance text-lg text-muted-foreground">Reveal gaps in understanding before they turn into rework, mistakes or mistrust.</p>
      </header>
      <PlansSection />
    </div>
  );
}

export default PricingPage;
