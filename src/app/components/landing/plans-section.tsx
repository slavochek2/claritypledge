/**
 * Three-plan pricing cards (P1794): Free, Premium, Custom.
 * The subscription button is the page's only filled primary; the others are blue-bordered.
 */
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import * as Sentry from "@sentry/react";
import { CheckIcon, MinusIcon } from "lucide-react";
import { useAuth } from "@/auth";
import { Button } from "@/components/ui/button";
import { analytics } from "@/lib/mixpanel";
import { isStripeLink } from "@/lib/stripe-links";
import { createCheckoutUrl } from "@/app/data/checkout-service";
import {
  CUSTOM_PLAN,
  CUSTOMER_PORTAL_URL,
  FREE_PLAN,
  PLAN_ROWS,
  SUBSCRIBE_NOTE,
  TRANSCRIPTION_FOOTNOTE,
  VAT_NOTE,
  YEARLY_BADGE,
  SUBSCRIPTION_MONTHLY_URL,
  SUBSCRIPTION_PLAN,
  SUBSCRIPTION_YEARLY_URL,
  periodFromSearch,
  signInHref,
  type BillingPeriod,
} from "./plans-config";
import { useCurrentPlan, type CurrentPlan } from "./use-current-plan";

// Size only: colour and focus ring come from the Button variant (P1568).
const BTN = "h-12 w-full px-6 font-semibold";

// Same event name as the old offer page, so the funnel stays one series.
function trackPlanClick(tier: string, destination: string, period?: BillingPeriod) {
  analytics.track("offers_cta_clicked", { tier, destination, placement: "plans", ...(period ? { period } : {}) });
}

const URLS: Record<BillingPeriod, string> = {
  monthly: SUBSCRIPTION_MONTHLY_URL,
  yearly: SUBSCRIPTION_YEARLY_URL,
};

function PlanCard({
  name,
  audience,
  price,
  emphasised = false,
  current = false,
  children,
  action,
  note,
  keepNoteSpace = false,
}: {
  name: string;
  /** One line: who the plan is for. */
  audience: string;
  price: React.ReactNode;
  emphasised?: boolean;
  /** The signed-in person has this plan. */
  current?: boolean;
  children: React.ReactNode;
  action: React.ReactNode;
  /** One short line under the button. */
  note?: string;
  /** Another card shows a note: side by side, keep its line free here so the buttons stay level. */
  keepNoteSpace?: boolean;
}) {
  return (
    <div
      className={`flex h-full flex-col rounded-2xl border bg-card p-6 shadow-sm sm:p-7 ${
        emphasised ? "border-blue-600 ring-2 ring-blue-600" : "border-border"
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-foreground">{name}</h2>
        {current && (
          <span className="whitespace-nowrap rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
            Your plan
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{audience}</p>
      <div className="mt-3 flex min-h-[3rem] items-end">{price}</div>
      <div className="mt-6 flex-1 border-t border-border pt-5">{children}</div>
      {/* The action comes last, after what the plan includes, and lines up across the cards. */}
      <div className="mt-8">{action}</div>
      {note && <p className="mt-3 text-center text-xs text-muted-foreground">{note}</p>}
      {!note && keepNoteSpace && <div className="mt-3 hidden h-4 lg:block" aria-hidden="true" />}
    </div>
  );
}

/** The same rows, in the same order, on Free and Premium, so the two read side by side. */
function PlanRows({ plan }: { plan: "free" | "subscription" }) {
  return (
    <ul className="space-y-3">
      {PLAN_ROWS.map((row) => {
        const value = row[plan];
        const included = value !== false;
        return (
          <li key={row.label} className="flex items-start justify-between gap-3 text-sm">
            <span className={`flex gap-2 ${included ? "text-foreground" : "text-muted-foreground"}`}>
              {included ? (
                <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
              ) : (
                <MinusIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              <span>
                {row.label}
                {row.footnote && <sup aria-hidden="true">*</sup>}
                {row.footnote && <span className="sr-only"> (see note below the plans)</span>}
                {!included && <span className="sr-only"> (not included)</span>}
                {row.note && <span className="block text-xs text-muted-foreground">{row.note}</span>}
              </span>
            </span>
            {typeof value === "string" && <span className="shrink-0 text-right font-medium text-foreground">{value}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function PeriodToggle({ period, onChange }: { period: BillingPeriod; onChange: (p: BillingPeriod) => void }) {
  // One blue-bordered pill holding both options (founder's choice). Colour and focus ring come from the
  // Button variants (P1568); the chosen side is the light-blue outline variant, never filled, so the
  // Subscribe button stays the page's only filled primary (P955).
  const option = (value: BillingPeriod, label: string, badge?: string) => (
    <Button
      type="button"
      variant={period === value ? "outline" : "ghost"}
      aria-pressed={period === value}
      aria-label={badge ? `${label}, ${badge}` : label}
      onClick={() => onChange(value)}
      className="h-10 gap-2 whitespace-nowrap rounded-full px-4 font-semibold shadow-none sm:px-5"
    >
      {label}
      {badge && (
        <span className="whitespace-nowrap rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
          {badge}
        </span>
      )}
    </Button>
  );
  return (
    <div role="group" aria-label="Billing period" className="inline-flex gap-1 rounded-full border border-blue-600 bg-card p-1">
      {option("monthly", "Monthly")}
      {option("yearly", "Yearly", YEARLY_BADGE)}
    </div>
  );
}

/**
 * P1822 D2: a signed-in buyer's checkout is created on the server for their own account, so the buyer cannot be
 * changed from the address bar. No fallback to the Payment Link: that is the weakness this replaces.
 */
function SignedInCheckout({ period, label }: { period: BillingPeriod; label: string }) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<"failed" | "already_premium" | null>(null);
  const start = async () => {
    trackPlanClick("subscription", "stripe", period);
    setBusy(true);
    setOutcome(null);
    const result = await createCheckoutUrl(period === "yearly" ? "year" : "month");
    if (result.kind === "url") {
      window.location.assign(result.url);
      return;
    }
    setBusy(false);
    setOutcome(result.kind);
  };
  return (
    <div className="w-full">
      <Button className={BTN} onClick={start} disabled={busy} data-testid="plan-subscription-cta">
        {busy ? "Opening checkout…" : label}
      </Button>
      {outcome === "failed" && (
        <p role="alert" className="mt-2 text-sm text-destructive" data-testid="plan-checkout-error">
          Checkout didn't open. Please try again.
        </p>
      )}
      {outcome === "already_premium" && (
        <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="plan-already-premium">
          You're already on Premium.{" "}
          <a href={CUSTOMER_PORTAL_URL} className="text-blue-700 underline" rel="noopener noreferrer">Manage your subscription</a>
        </p>
      )}
    </div>
  );
}

function SubscriptionCta({ period }: { period: BillingPeriod }) {
  const { user } = useAuth();
  const url = URLS[period];
  const label = `Subscribe for ${SUBSCRIPTION_PLAN.prices[period].amount}${SUBSCRIPTION_PLAN.prices[period].unit}`;
  // Signed in: the server creates the checkout (D2), so the legacy link's state is irrelevant here.
  if (user) {
    return <SignedInCheckout period={period} label={label} />;
  }
  if (!isStripeLink(url)) {
    return (
      <span
        aria-disabled="true"
        data-testid="plan-subscription-cta"
        className="inline-flex h-12 w-full cursor-not-allowed items-center justify-center rounded-md border border-border bg-muted px-6 text-sm font-semibold text-muted-foreground"
      >
        Checkout temporarily unavailable
      </span>
    );
  }
  return (
    <Button asChild className={BTN}>
      <Link
        to={signInHref(period)}
        data-testid="plan-subscription-cta"
        onClick={() => trackPlanClick("subscription", "sign-in", period)}
      >
        {label}
      </Link>
    </Button>
  );
}

/** A Premium member has nothing left to buy here, so this is blue-bordered, not the filled primary. */
function ManageSubscription() {
  return (
    <Button asChild variant="outline" className={BTN}>
      <a
        href={CUSTOMER_PORTAL_URL}
        rel="noopener noreferrer"
        data-testid="plan-manage-cta"
        onClick={() => trackPlanClick("subscription", "portal")}
      >
        Manage subscription
      </a>
    </Button>
  );
}

function SubscriptionCard({ period, plan }: { period: BillingPeriod; plan: CurrentPlan }) {
  const price = SUBSCRIPTION_PLAN.prices[period];
  // Only a confirmed Premium answer removes the buy button; an unknown plan may still buy.
  const isMember = plan === "premium";
  return (
    <PlanCard
      name={SUBSCRIPTION_PLAN.name}
      audience={SUBSCRIPTION_PLAN.audience}
      emphasised
      current={isMember}
      price={
        <div className="flex items-end gap-1">
          <span className="text-4xl font-bold text-foreground">{price.amount}</span>
          <span className="pb-0.5 text-sm leading-tight text-muted-foreground">
            <span className="block">{price.unit}</span>
            {price.note && <span className="block whitespace-nowrap text-xs">{price.note}</span>}
          </span>
        </div>
      }
      action={isMember ? <ManageSubscription /> : <SubscriptionCta period={period} />}
      note={isMember ? undefined : SUBSCRIBE_NOTE}
    >
      <PlanRows plan="subscription" />
    </PlanCard>
  );
}

function FreeCard({ plan }: { plan: CurrentPlan }) {
  const { user } = useAuth();
  return (
    <PlanCard
      name={FREE_PLAN.name}
      audience={FREE_PLAN.audience}
      current={plan === "free"}
      keepNoteSpace={plan !== "premium"}
      price={<span className="text-4xl font-bold text-foreground">{FREE_PLAN.price}</span>}
      action={
        <Button asChild variant="outline" className={BTN}>
          <Link
            to={user ? "/chats" : "/signup"}
            data-testid="plan-free-cta"
            onClick={() => trackPlanClick("free", user ? "chats" : "signup")}
          >
            {user ? "Open chats" : "Start free"}
          </Link>
        </Button>
      }
    >
      <PlanRows plan="free" />
    </PlanCard>
  );
}

function CustomCard({ plan }: { plan: CurrentPlan }) {
  return (
    <PlanCard
      name={CUSTOM_PLAN.name}
      audience={CUSTOM_PLAN.audience}
      keepNoteSpace={plan !== "premium"}
      price={<span className="text-2xl font-bold text-foreground">{CUSTOM_PLAN.price}</span>}
      action={
        <Button asChild variant="outline" className={BTN}>
          <Link to="/intro" data-testid="plan-custom-cta" onClick={() => trackPlanClick("custom", "intro")}>
            Book 15 minutes
          </Link>
        </Button>
      }
    >
      <p className="mb-3 text-sm font-medium text-foreground">{CUSTOM_PLAN.lead}</p>
      <ul className="space-y-3">
        {CUSTOM_PLAN.items.map((item) => (
          <li key={item} className="flex gap-2 text-sm text-foreground">
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </PlanCard>
  );
}

// One alert per page load, not per mount: a broken link is a deploy fault, not a visitor event.
let brokenLinkAlerted = false;

function useBrokenLinkAlert() {
  const monthlyBroken = !isStripeLink(SUBSCRIPTION_MONTHLY_URL);
  const yearlyBroken = !isStripeLink(SUBSCRIPTION_YEARLY_URL);
  useEffect(() => {
    if (brokenLinkAlerted || (!monthlyBroken && !yearlyBroken)) return;
    brokenLinkAlerted = true;
    const message = "P1794: Stripe subscription payment link unset/invalid on /pricing";
    if (monthlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "monthly" } });
    if (yearlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "yearly" } });
  }, [monthlyBroken, yearlyBroken]);
}

export function PlansSection() {
  const { search } = useLocation();
  const { user } = useAuth();
  const plan = useCurrentPlan(user?.id);
  useBrokenLinkAlert();
  const subscribed = new URLSearchParams(search).get("subscribed") === "1";
  // The period lives in the URL, so refresh, back and a shared link keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const period = periodFromSearch(`?${searchParams.toString()}`);
  const setPeriod = (next: BillingPeriod) =>
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === "yearly") params.set("period", "yearly");
        else params.delete("period");
        return params;
      },
      { replace: true },
    );
  return (
    <section className="px-4 pb-16 lg:pb-20">
      <div className="container mx-auto max-w-6xl">
        {subscribed && (
          <p
            role="status"
            data-testid="pricing-subscribed"
            className="mb-6 rounded-md border border-green-600 bg-green-50 px-4 py-3 text-sm text-green-800"
          >
            Thank you for subscribing.{" "}
            <a href={CUSTOMER_PORTAL_URL} rel="noopener noreferrer" className="font-medium underline">
              Manage or cancel your subscription
            </a>
            .
          </p>
        )}
        <div className="mb-8 flex justify-center">
          <PeriodToggle period={period} onChange={setPeriod} />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <FreeCard plan={plan} />
          <SubscriptionCard period={period} plan={plan} />
          <CustomCard plan={plan} />
        </div>
        <div className="mx-auto mt-8 max-w-3xl space-y-2 text-center text-xs text-muted-foreground">
          <p>* {TRANSCRIPTION_FOOTNOTE}</p>
          <p>{VAT_NOTE}</p>
        </div>
      </div>
    </section>
  );
}
