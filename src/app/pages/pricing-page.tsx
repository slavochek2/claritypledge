/**
 * Pricing page (P1794): three plans (Free, Premium, Guided start from P1866), with Custom below them.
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
        description="Guided start: $1,200 for 3 months with the founder as your guide. Free for one-on-one calls. Premium at $29 a month adds group calls, video recording and more transcription."
      />
      <header className="px-4 pt-20 pb-10 text-center lg:pt-24">
        <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">Keep your high-stakes meetings from getting stuck</h1>
        <p className="mt-4 text-balance text-lg text-muted-foreground">Make sure everyone is understood the way they mean it. Start with the founder as your guide, then carry on by yourself.</p>
      </header>
      <PlansSection />
    </div>
  );
}

export default PricingPage;
