/**
 * Three-plan pricing cards (P1794): Free, Subscription, Custom offer.
 * The subscription button is the page's only filled primary; the others are blue-bordered.
 */
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import * as Sentry from "@sentry/react";
import { CheckIcon } from "lucide-react";
import { useAuth } from "@/auth";
import { isStripeLink } from "@/lib/stripe-links";
import {
  CUSTOM_PLAN,
  FREE_PLAN,
  SUBSCRIPTION_MONTHLY_URL,
  SUBSCRIPTION_PLAN,
  SUBSCRIPTION_YEARLY_URL,
  checkoutHref,
  periodFromSearch,
  signInHref,
  type BillingPeriod,
} from "./plans-config";

const BTN = "inline-flex h-12 w-full items-center justify-center rounded-md px-6 text-sm font-semibold";
const SECONDARY = `${BTN} border border-blue-600 text-blue-700 hover:bg-blue-50`;
const PRIMARY = `${BTN} bg-blue-600 text-white hover:bg-blue-700`;

const URLS: Record<BillingPeriod, string> = {
  monthly: SUBSCRIPTION_MONTHLY_URL,
  yearly: SUBSCRIPTION_YEARLY_URL,
};

function PlanCard({
  name,
  outcome,
  items,
  price,
  emphasised = false,
  footer,
  children,
}: {
  name: string;
  outcome: string;
  items: string[];
  price: React.ReactNode;
  emphasised?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex h-full flex-col rounded-2xl border bg-card p-6 shadow-sm sm:p-7 ${
        emphasised ? "border-blue-600 ring-2 ring-blue-600" : "border-border"
      }`}
    >
      <h2 className="text-xl font-bold text-foreground">{name}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{outcome}</p>
      <div className="mt-4 min-h-[3.5rem]">{price}</div>
      <ul className="my-5 flex-1 space-y-2.5">
        {items.map((item) => (
          <li key={item} className="flex gap-2 text-sm text-foreground">
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      {children}
      {footer}
    </div>
  );
}

function PeriodToggle({ period, onChange }: { period: BillingPeriod; onChange: (p: BillingPeriod) => void }) {
  const option = (value: BillingPeriod, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={period === value}
      onClick={() => onChange(value)}
      className={`h-10 flex-1 rounded-md border px-4 text-sm font-medium text-blue-700 ${
        period === value ? "border-blue-600 bg-blue-50" : "border-blue-200"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div role="radiogroup" aria-label="Billing period" className="mb-4 flex gap-2">
      {option("monthly", "Monthly")}
      {option("yearly", "Yearly")}
    </div>
  );
}

function SubscriptionCta({ period }: { period: BillingPeriod }) {
  const { user } = useAuth();
  const url = URLS[period];
  const label = `Subscribe for ${SUBSCRIPTION_PLAN.prices[period].amount}${SUBSCRIPTION_PLAN.prices[period].unit}`;
  if (!isStripeLink(url)) {
    return (
      <span
        aria-disabled="true"
        data-testid="plan-subscription-cta"
        className={`${BTN} cursor-not-allowed border border-border bg-muted text-muted-foreground`}
      >
        Checkout temporarily unavailable
      </span>
    );
  }
  if (user) {
    return (
      <a href={checkoutHref(url, user.id)} rel="noopener noreferrer" data-testid="plan-subscription-cta" className={PRIMARY}>
        {label}
      </a>
    );
  }
  return (
    <Link to={signInHref(period)} data-testid="plan-subscription-cta" className={PRIMARY}>
      {label}
    </Link>
  );
}

function SubscriptionCard({ initial }: { initial: BillingPeriod }) {
  const [period, setPeriod] = useState<BillingPeriod>(initial);
  const price = SUBSCRIPTION_PLAN.prices[period];
  return (
    <PlanCard
      name={SUBSCRIPTION_PLAN.name}
      outcome={SUBSCRIPTION_PLAN.outcome}
      items={SUBSCRIPTION_PLAN.items}
      emphasised
      price={
        <div>
          <span className="text-3xl font-bold text-foreground">{price.amount}</span>
          <span className="text-sm text-muted-foreground">{price.unit}</span>
          {price.small && <p className="text-xs text-muted-foreground">{price.small}</p>}
        </div>
      }
      footer={<p className="mt-3 text-center text-xs text-muted-foreground">{SUBSCRIPTION_PLAN.note}</p>}
    >
      <PeriodToggle period={period} onChange={setPeriod} />
      <SubscriptionCta period={period} />
    </PlanCard>
  );
}

function FreeCard() {
  const { user } = useAuth();
  return (
    <PlanCard
      name={FREE_PLAN.name}
      outcome={FREE_PLAN.outcome}
      items={FREE_PLAN.items}
      price={<span className="text-3xl font-bold text-foreground">{FREE_PLAN.price}</span>}
    >
      <Link to={user ? "/chats" : "/signup"} data-testid="plan-free-cta" className={SECONDARY}>
        Start free
      </Link>
    </PlanCard>
  );
}

function CustomCard() {
  return (
    <PlanCard
      name={CUSTOM_PLAN.name}
      outcome={CUSTOM_PLAN.outcome}
      items={CUSTOM_PLAN.items}
      price={<span className="text-sm text-muted-foreground">{CUSTOM_PLAN.priceLine}</span>}
    >
      <Link to="/intro" data-testid="plan-custom-cta" className={SECONDARY}>
        Talk to us
      </Link>
    </PlanCard>
  );
}

function useBrokenLinkAlert() {
  const monthlyBroken = !isStripeLink(SUBSCRIPTION_MONTHLY_URL);
  const yearlyBroken = !isStripeLink(SUBSCRIPTION_YEARLY_URL);
  useEffect(() => {
    const message = "P1794: Stripe subscription payment link unset/invalid on /pricing";
    if (monthlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "monthly" } });
    if (yearlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "yearly" } });
  }, [monthlyBroken, yearlyBroken]);
}

export function PlansSection() {
  const { search } = useLocation();
  useBrokenLinkAlert();
  const subscribed = new URLSearchParams(search).get("subscribed") === "1";
  return (
    <section className="px-4 pb-16 lg:pb-20">
      <div className="container mx-auto max-w-6xl">
        {subscribed && (
          <p
            role="status"
            data-testid="pricing-subscribed"
            className="mb-6 rounded-md border border-green-600 bg-green-50 px-4 py-3 text-sm text-green-800"
          >
            Thank you for subscribing. Your Stripe receipt has a link to manage or cancel it.
          </p>
        )}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <FreeCard />
          <SubscriptionCard initial={periodFromSearch(search)} />
          <CustomCard />
        </div>
      </div>
    </section>
  );
}
