/**
 * Three plans in a row (P1794, P1866): Free, Guided start in the middle, Premium. Custom, for companies, is a strip below them.
 * Guided start holds the page's only filled button; every other plan button is blue-bordered.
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
import { SUPPORT_EMAIL } from "@/app/data/support";
import { SUPPORT_PATH } from "@/app/data/support-access";
import { useSupportAccess } from "@/app/hooks/use-support-access";
import {
  CUSTOM_PLAN,
  CUSTOMER_PORTAL_URL,
  FREE_PLAN,
  GUIDED_START,
  GUIDED_START_URL,
  PLAN_ROWS,
  SUBSCRIBE_NOTE,
  TRANSCRIPTION_FOOTNOTE,
  GUARANTEE_FOOTNOTE,
  VAT_NOTE,
  YEARLY_BADGE,
  checkoutHref,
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
  current = false,
  children,
  action,
  note,
  featured = false,
  badge,
}: {
  name: string;
  /** One line: who the plan is for. */
  audience: string;
  price: React.ReactNode;
  /** The signed-in person has this plan. */
  current?: boolean;
  children: React.ReactNode;
  action: React.ReactNode;
  /** One short line under the button. */
  note?: string;
  /** The plan the page leads with: a blue ring around the card. */
  featured?: boolean;
  /** A short promise shown under the price. */
  badge?: string;
}) {
  return (
    <div
      className={`flex h-full flex-col rounded-2xl border bg-card p-6 shadow-sm ${featured ? "border-blue-600 ring-2 ring-blue-600" : "border-border"}`}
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
      {/* Side by side, every card keeps the same room for the price and what sits under it (the guarantee badge,
          the yearly link), so the dividers and the lists below line up across the three cards. */}
      <div className="lg:min-h-[7.5rem] xl:min-h-[6.5rem]">
        <div className="mt-3 flex min-h-[3rem] items-start">{price}</div>
        {badge && (
          <p className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-blue-100 px-3 py-1 text-sm font-semibold text-blue-700">
            <CheckIcon className="h-4 w-4" aria-hidden="true" />
            <span>
              {badge}
              <span aria-hidden="true">†</span>
              <span className="sr-only"> (conditions below the plans)</span>
            </span>
          </p>
        )}
      </div>
      <div className="mt-6 flex-1 border-t border-border pt-5">{children}</div>
      {/* The action comes last, after what the plan includes, and lines up across the cards. */}
      <div className="mt-8">{action}</div>
      {/* Side by side, every card keeps room for the note (two lines below xl, where it wraps), so the buttons stay level. */}
      <p className={`mt-3 text-balance text-center text-xs text-muted-foreground lg:min-h-8 xl:min-h-4 ${note ? "" : "hidden lg:block"}`}>{note}</p>
    </div>
  );
}

/** One line of a plan: the label on the left, the allowance on the right. */
function PlanLine({
  label,
  value,
  note,
  footnote,
  wideNote = false,
}: {
  label: string;
  value: string | boolean;
  note?: string;
  footnote?: boolean;
  /** A long note runs the full width under the row, not squeezed beside the value (P1881). */
  wideNote?: boolean;
}) {
  const included = value !== false;
  return (
    <li className="text-sm">
      <div className="flex items-start justify-between gap-3">
        <span className={`flex gap-2 ${included ? "text-foreground" : "text-muted-foreground"}`}>
          {included ? (
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
          ) : (
            <MinusIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <span>
            {label}
            {footnote && <sup aria-hidden="true">*</sup>}
            {footnote && <span className="sr-only"> (see note below the plans)</span>}
            {!included && <span className="sr-only"> (not included)</span>}
            {note && !wideNote && <span className="block text-xs text-muted-foreground">{note}</span>}
          </span>
        </span>
        {typeof value === "string" && <span className="shrink-0 text-right font-medium text-foreground">{value}</span>}
      </div>
      {note && wideNote && <p className="pl-6 text-xs text-muted-foreground">{note}</p>}
    </li>
  );
}

/** The same rows, in the same order, on Free and Premium, so the two read side by side. */
function PlanRows({ plan }: { plan: "free" | "subscription" }) {
  return (
    <ul className="space-y-3">
      {PLAN_ROWS.map((row) => (
        <PlanLine key={row.label} label={row.label} value={row[plan]} note={row.note} footnote={row.footnote} />
      ))}
    </ul>
  );
}

/**
 * Yearly is a Premium-only choice, so it is a link under Premium's price, not a switch over the whole page (founder):
 * the three prices stay on one line and read side by side.
 */
function PeriodLink({ period, onChange }: { period: BillingPeriod; onChange: (p: BillingPeriod) => void }) {
  const { yearly, monthly } = SUBSCRIPTION_PLAN.prices;
  const toYearly = period === "monthly";
  return (
    <button
      type="button"
      data-testid="plan-period-switch"
      onClick={() => onChange(toYearly ? "yearly" : "monthly")}
      className="-my-2.5 mt-[-0.375rem] rounded-sm py-2.5 text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      {toYearly ? `or ${yearly.amount} a year, ${YEARLY_BADGE}` : `or ${monthly.amount} a month`}
    </button>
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
      <Button variant="outline" className={BTN} onClick={start} disabled={busy} data-testid="plan-subscription-cta">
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
    <Button asChild variant="outline" className={BTN}>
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

function SubscriptionCard({
  period,
  plan,
  onPeriodChange,
}: {
  period: BillingPeriod;
  plan: CurrentPlan;
  onPeriodChange: (p: BillingPeriod) => void;
}) {
  const price = SUBSCRIPTION_PLAN.prices[period];
  // Only a confirmed Premium answer removes the buy button; an unknown plan may still buy.
  const isMember = plan === "premium";
  return (
    <PlanCard
      name={SUBSCRIPTION_PLAN.name}
      audience={SUBSCRIPTION_PLAN.audience}
      current={isMember}
      price={
        <div className="flex flex-col items-start">
          <div className="flex items-end gap-1">
            <span className="text-4xl font-bold text-foreground">{price.amount}</span>
            <span className="pb-0.5 text-sm leading-tight text-muted-foreground">
              <span className="block">{price.unit}</span>
              {price.note && <span className="block whitespace-nowrap text-xs">{price.note}</span>}
            </span>
          </div>
          <PeriodLink period={period} onChange={onPeriodChange} />
        </div>
      }
      action={isMember ? <ManageSubscription /> : <SubscriptionCta period={period} />}
      note={isMember ? undefined : SUBSCRIBE_NOTE}
    >
      <PlanRows plan="subscription" />
    </PlanCard>
  );
}

/** Signed in, everyone already has Free, so the card shows no button (the founder's rule; Slack and Notion do the same). */
function FreeCard({ plan }: { plan: CurrentPlan }) {
  const { user } = useAuth();
  return (
    <PlanCard
      name={FREE_PLAN.name}
      audience={FREE_PLAN.audience}
      current={plan === "free"}
      price={<span className="text-4xl font-bold text-foreground">{FREE_PLAN.price}</span>}
      action={
        user ? null : (
          <Button asChild variant="outline" className={BTN}>
            <Link to="/signup" data-testid="plan-free-cta" onClick={() => trackPlanClick("free", "signup")}>
              Start free
            </Link>
          </Button>
        )
      }
    >
      <PlanRows plan="free" />
    </PlanCard>
  );
}

/** Sells directly through a Stripe Payment Link; a signed-in buyer's profile id rides along for matching by hand. */
function GuidedStartCta() {
  const { user } = useAuth();
  if (!isStripeLink(GUIDED_START_URL)) {
    return (
      <span
        aria-disabled="true"
        data-testid="guided-start-cta"
        className="inline-flex h-12 w-full cursor-not-allowed items-center justify-center rounded-md border border-border bg-muted px-6 text-sm font-semibold text-muted-foreground"
      >
        Checkout temporarily unavailable
      </span>
    );
  }
  return (
    <Button asChild className={BTN}>
      <a
        href={checkoutHref(GUIDED_START_URL, user?.id ?? null)}
        rel="noopener noreferrer"
        data-testid="guided-start-cta"
        onClick={() => trackPlanClick("guided_start", "stripe")}
      >
        {GUIDED_START.cta}
      </a>
    </Button>
  );
}

function GuidedStartCard() {
  return (
    <PlanCard
      featured
      name={GUIDED_START.name}
      audience={GUIDED_START.audience}
      price={
        <p data-testid="guided-start-price" className="flex flex-wrap items-end gap-x-1">
          <span className="text-4xl font-bold text-foreground">{GUIDED_START.price}</span>{" "}
          <span className="pb-0.5 text-sm text-muted-foreground">{GUIDED_START.duration}</span>
        </p>
      }
      badge={GUIDED_START.guarantee}
      action={<GuidedStartCta />}
    >
      <p className="mb-4 text-sm font-semibold text-foreground">{GUIDED_START.includes}</p>
      <ul className="space-y-3">
        {GUIDED_START.rows.map((row) => (
          <PlanLine key={row.label} {...row} />
        ))}
      </ul>
    </PlanCard>
  );
}

/** For companies, not a fourth choice for one person, so it sits under the plans and not among them. */
function CustomStrip() {
  return (
    <div
      data-testid="plan-custom"
      className="mt-6 flex flex-col gap-5 rounded-2xl border border-border bg-card p-6 shadow-sm lg:flex-row lg:items-center lg:gap-10"
    >
      <div className="lg:w-64 lg:shrink-0">
        <h2 className="text-xl font-bold text-foreground">{CUSTOM_PLAN.name}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{CUSTOM_PLAN.audience}</p>
      </div>
      <ul className="grid flex-1 gap-x-8 gap-y-1.5 text-sm text-foreground sm:grid-cols-2">
        {CUSTOM_PLAN.items.map((item) => (
          <li key={item} className="flex gap-2">
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
      {/* A text link, not a fourth plan button: Custom is a conversation, not a plan to pick (founder). */}
      <div className="lg:shrink-0">
        <Link
          to="/intro"
          data-testid="plan-custom-cta"
          onClick={() => trackPlanClick("custom", "intro")}
          className="inline-flex min-h-10 items-center gap-1 rounded-sm text-base font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          Book a 15-min call <span aria-hidden="true">→</span>
        </Link>
      </div>
    </div>
  );
}

const QUESTION_LINK =
  "inline-flex min-h-10 items-center gap-1 rounded-sm font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600";

/** Who can see Support asks there, without leaving the app; everyone else gets an email to the same team. */
function QuestionsLine() {
  const { user, isLoading } = useAuth();
  const { visible, loaded } = useSupportAccess();
  // Until a signed-in person's access is known, a click must not open their mail program.
  const pending = isLoading || (!!user && !loaded);
  return (
    <p data-testid="pricing-questions" className="mt-8 flex items-center justify-center gap-2 text-base text-muted-foreground">
      Questions?
      {pending ? (
        <span className="inline-flex min-h-10 items-center gap-1 font-semibold text-muted-foreground">
          Ask us <span aria-hidden="true">→</span>
        </span>
      ) : visible ? (
        <Link to={SUPPORT_PATH} className={QUESTION_LINK}>
          Ask us <span aria-hidden="true">→</span>
        </Link>
      ) : (
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Pricing question")}`} className={QUESTION_LINK}>
          Ask us <span aria-hidden="true">→</span>
        </a>
      )}
    </p>
  );
}

// One alert per page load, not per mount: a broken link is a deploy fault, not a visitor event.
let brokenLinkAlerted = false;

function useBrokenLinkAlert() {
  const monthlyBroken = !isStripeLink(SUBSCRIPTION_MONTHLY_URL);
  const yearlyBroken = !isStripeLink(SUBSCRIPTION_YEARLY_URL);
  const guidedBroken = !isStripeLink(GUIDED_START_URL);
  useEffect(() => {
    if (brokenLinkAlerted || (!monthlyBroken && !yearlyBroken && !guidedBroken)) return;
    brokenLinkAlerted = true;
    const message = "P1794: Stripe subscription payment link unset/invalid on /pricing";
    if (monthlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "monthly" } });
    if (yearlyBroken) Sentry.captureMessage(message, { level: "error", tags: { feature: "p1794-pricing", period: "yearly" } });
    if (guidedBroken) {
      Sentry.captureMessage("P1866: Guided start payment link unset/invalid on /pricing", { level: "error", tags: { feature: "p1866-guided-start" } });
    }
  }, [monthlyBroken, yearlyBroken, guidedBroken]);
}

export function PlansSection() {
  const { search } = useLocation();
  const { user } = useAuth();
  const plan = useCurrentPlan(user?.id);
  useBrokenLinkAlert();
  const params = new URLSearchParams(search);
  const subscribed = params.get("subscribed") === "1";
  const boughtGuidedStart = subscribed && params.get("plan") === "guided_start";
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
            {boughtGuidedStart ? (
              "Thank you for starting Guided start. The founder will email you to book your first session."
            ) : (
              <>
                Thank you for subscribing.{" "}
                <a href={CUSTOMER_PORTAL_URL} rel="noopener noreferrer" className="font-medium underline">
                  Manage or cancel your subscription
                </a>
                .
              </>
            )}
          </p>
        )}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <FreeCard plan={plan} />
          <GuidedStartCard />
          <SubscriptionCard period={period} plan={plan} onPeriodChange={setPeriod} />
        </div>
        <CustomStrip />
        <QuestionsLine />
        <div className="mx-auto mt-8 max-w-3xl space-y-2 text-center text-xs text-muted-foreground">
          <p>* {TRANSCRIPTION_FOOTNOTE}</p>
          <p>† {GUARANTEE_FOOTNOTE}</p>
          <p>{VAT_NOTE}</p>
        </div>
      </div>
    </section>
  );
}
