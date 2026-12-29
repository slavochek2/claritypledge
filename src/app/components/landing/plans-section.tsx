/**
 * Three plans in a row (P1794, P1866): Free, Premium, Guided start (highlighted). Custom, for companies, is a strip below them.
 * Guided start holds the page's only filled button; every other plan button is blue-bordered.
 */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CheckIcon, MinusIcon } from "lucide-react";
import { useAuth } from "@/auth";
import { Button } from "@/components/ui/button";
import { analytics } from "@/lib/mixpanel";
import { SUPPORT_EMAIL } from "@/app/data/support";
import { SUPPORT_PATH } from "@/app/data/support-access";
import { useSupportAccess } from "@/app/hooks/use-support-access";
import { CheckoutCta } from "./checkout-cta";
import { ManageSubscription } from "./manage-subscription";
import {
  ASK_GUIDED_START_HREF,
  CUSTOM_PLAN,
  FREE_PLAN,
  GUIDED_START,
  PLAN_BUTTON,
  PLAN_ROWS,
  HOURS_FOOTNOTE,
  GUARANTEE_FOOTNOTE,
  VAT_NOTE,
  PRICE_UNIT,
  CURRENCY,
  SUBSCRIPTION_PLAN,
  periodFromSearch,
  type BillingPeriod,
} from "./plans-config";
import type { Billing } from "@/app/data/plan-service";
import { billingDay, billingLine } from "@/app/components/plans/plan-usage-model";
import { useCurrentPlan, type CurrentPlan, type PlanOnPage } from "./use-current-plan";

const STRIPE_PERIOD = { monthly: "month", yearly: "year" } as const;

// Same event name as the old offer page, so the funnel stays one series.
function trackPlanClick(tier: string, destination: string, period?: BillingPeriod) {
  analytics.track("offers_cta_clicked", { tier, destination, placement: "plans", ...(period ? { period } : {}) });
}

/**
 * Side by side, the three cards share four rows (name, price, what is included, button), so the dividers and
 * the buttons line up whatever each card says. Every card must therefore render all four.
 */
const CARD_ROWS = "lg:row-span-4 lg:grid lg:grid-rows-subgrid lg:gap-y-0";

function PlanCard({
  name,
  audience,
  price,
  current = false,
  children,
  action,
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
  /** The plan the page leads with: a blue ring around the card. */
  featured?: boolean;
  /** A short promise shown under the price. */
  badge?: string;
}) {
  return (
    <div
      className={`flex h-full flex-col rounded-2xl border bg-card p-6 shadow-sm ${CARD_ROWS} ${featured ? "border-blue-600 ring-2 ring-blue-600" : "border-border"}`}
    >
      <div>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-foreground">{name}</h2>
          {current && (
            <span className="whitespace-nowrap rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
              <Trans>Your plan</Trans>
            </span>
          )}
        </div>
        <p className="mt-1 text-balance text-sm text-muted-foreground">{audience}</p>
      </div>
      <div>
        <div className="mt-3">{price}</div>
        {badge && (
          <p className="mt-3 inline-flex w-fit items-center gap-1 rounded-full bg-blue-100 px-2.5 py-1 text-sm font-semibold text-blue-700">
            <CheckIcon className="h-4 w-4" aria-hidden="true" />
            <span>
              {badge}
              <sup aria-hidden="true">**</sup>
              <span className="sr-only"> <Trans>(conditions below the plans)</Trans></span>
            </span>
          </p>
        )}
      </div>
      <div data-testid="plan-includes" className="mt-6 flex-1 border-t border-border pt-5">{children}</div>
      {/* The action comes last, after what the plan includes. */}
      <div className="mt-8">{action}</div>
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
            {footnote && <span className="sr-only"> <Trans>(see note below the plans)</Trans></span>}
            {!included && <span className="sr-only"> <Trans>(not included)</Trans></span>}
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
  useLanguage();
  return (
    <ul className="space-y-3">
      {PLAN_ROWS.map((row) => (
        <PlanLine key={row.label} label={row.label} value={row[plan]} note={row.note} footnote={row.footnote} />
      ))}
    </ul>
  );
}

/** The other period is a link under Premium's price, not a switch over the whole page: the choice belongs to Premium only (founder). */
function PeriodLink({ period, onChange }: { period: BillingPeriod; onChange: (p: BillingPeriod) => void }) {
  useLanguage();
  const other: BillingPeriod = period === "monthly" ? "yearly" : "monthly";
  return (
    <button
      type="button"
      data-testid="plan-period-switch"
      onClick={() => onChange(other)}
      className="-mb-2.5 rounded-sm py-2.5 text-left text-sm font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      {SUBSCRIPTION_PLAN.prices[other].switchTo}
    </button>
  );
}

function SubscriptionCta({ period }: { period: BillingPeriod }) {
  useLanguage();
  return (
    <CheckoutCta
      key={period}
      purchase={{ period: STRIPE_PERIOD[period], amount: SUBSCRIPTION_PLAN.prices[period].cents, currency: CURRENCY }}
      mark="1"
      period={period}
      label={t`Subscribe`}
      variant="outline"
      testId="plan-subscription-cta"
      onOpen={(destination) => trackPlanClick("subscription", destination, period)}
    />
  );
}

const manage = <ManageSubscription onOpen={() => trackPlanClick("subscription", "portal")} />;

/** In place of a buy button, while the payment just made is being confirmed. */
type SettingUpState = PlanOnPage["settingUp"];
function SettingUp({ state }: { state: SettingUpState }) {
  useLanguage();
  return (
    <p role="status" data-testid="plan-setting-up" className="flex min-h-12 items-center text-sm text-muted-foreground">
      {state === "late" ? t`Your payment is still being confirmed. Reload the page in a few minutes.` : t`Setting up your plan…`}
    </p>
  );
}

/** What Premium's card offers: nothing to buy while Guided start includes it or a payment is being confirmed. */
function subscriptionAction(period: BillingPeriod, { isMember, inGuidedStart, settingUp }: { isMember: boolean; inGuidedStart: boolean; settingUp: SettingUpState }) {
  if (inGuidedStart) return <p data-testid="premium-in-guided-start" className="flex h-12 items-center text-sm text-muted-foreground"><Trans>Included in your Guided start</Trans></p>;
  if (isMember) return manage;
  return settingUp ? <SettingUp state={settingUp} /> : <SubscriptionCta period={period} />;
}

function SubscriptionCard({
  period: chosen,
  plan,
  billing,
  settingUp,
  onPeriodChange,
}: {
  period: BillingPeriod;
  plan: CurrentPlan;
  billing: Billing | null;
  settingUp: SettingUpState;
  onPeriodChange: (p: BillingPeriod) => void;
}) {
  useLanguage();
  const inGuidedStart = !!billing?.guided;
  // A subscriber sees the price they pay and when it renews, not the choice they already made.
  const own = billing && !billing.guided ? billing : null;
  const period = own?.period ?? chosen;
  const price = SUBSCRIPTION_PLAN.prices[period];
  // Only a confirmed Premium answer (stored as "premium") removes the buy button; an unknown plan may still buy.
  const isMember = plan === "premium";
  return (
    <PlanCard
      name={SUBSCRIPTION_PLAN.name}
      audience={SUBSCRIPTION_PLAN.audience}
      current={isMember && !inGuidedStart}
      price={
        <div className="flex flex-col items-start" data-testid="premium-price">
          <p className="flex items-end gap-2">
            <span className="text-4xl font-bold text-foreground">{price.amount}</span>{" "}
            <span className="pb-0.5 text-sm text-muted-foreground">{PRICE_UNIT}</span>
          </p>{" "}
          <p className="mt-1 text-sm font-medium text-foreground">{price.billed}</p>
          {own ? (
            <p data-testid="premium-renews" className="mt-1 text-sm font-medium text-foreground">{billingLine(own)}</p>
          ) : (
            <PeriodLink period={period} onChange={onPeriodChange} />
          )}
        </div>
      }
      action={subscriptionAction(period, { isMember, inGuidedStart, settingUp })}
    >
      <PlanRows plan="subscription" />
    </PlanCard>
  );
}

/** Signed in, everyone already has Free, so the card shows no button (the founder's rule; Slack and Notion do the same). */
function FreeCard({ plan }: { plan: CurrentPlan }) {
  useLanguage();
  const { user } = useAuth();
  return (
    <PlanCard
      name={FREE_PLAN.name}
      audience={FREE_PLAN.audience}
      current={plan === "free"}
      price={<span className="text-4xl font-bold text-foreground">{FREE_PLAN.price}</span>}
      action={
        user ? null : (
          <Button asChild variant="outline" className={PLAN_BUTTON}>
            <Link to="/signup" data-testid="plan-free-cta" onClick={() => trackPlanClick("free", "signup")}>
              <Trans>Start free</Trans>
            </Link>
          </Button>
        )
      }
    >
      <PlanRows plan="free" />
    </PlanCard>
  );
}

/** Sold through our own checkout, like Premium: a payment link would show some buyers another currency first (P1894 D11). */
function GuidedStartCta({ period }: { period: BillingPeriod }) {
  useLanguage();
  return (
    <CheckoutCta
      purchase={{ plan: "guided_start", period: STRIPE_PERIOD[period], amount: GUIDED_START.cents, currency: CURRENCY, then: SUBSCRIPTION_PLAN.prices.monthly.cents }}
      mark="guided_start"
      period={period}
      label={GUIDED_START.cta}
      variant="default"
      testId="guided-start-cta"
      onOpen={(destination) => trackPlanClick("guided_start", destination)}
    />
  );
}

/** Under the price: what follows the three months. A buyer reads it with their day. */
function GuidedStartTerm({ guided }: { guided: Billing | null }) {
  useLanguage();
  const line = "text-balance text-sm font-medium text-foreground";
  if (!guided) {
    return (
      <div className={`mt-1 ${line}`}>
        <p>{GUIDED_START.charge}</p>{" "}
        <p data-testid="guided-start-then">{GUIDED_START.then}</p>
      </div>
    );
  }
  // They may have switched to yearly at Stripe before the three months are over.
  const next = SUBSCRIPTION_PLAN.prices[guided.period];
  const day = billingDay(guided);
  const { amount } = next;
  return (
    <p data-testid="guided-start-until" className={`mt-1 ${line}`}>
      {!guided.continues
        ? t`Premium is included until ${day}. It then ends.`
        : guided.period === "yearly"
          ? t`Premium is included until ${day}, then ${amount}\u00a0/\u00a0month, billed annually`
          : t`Premium is included until ${day}, then ${amount}\u00a0/\u00a0month`}
    </p>
  );
}

/** Someone who already pays for Premium would pay twice: Guided start is added to their plan by hand. */
function AskAboutGuidedStart() {
  return (
    <Button asChild variant="outline" className={PLAN_BUTTON}>
      <a href={ASK_GUIDED_START_HREF} data-testid="guided-start-ask" onClick={() => trackPlanClick("guided_start", "email")}>
        <Trans>Ask us to add it</Trans>
      </a>
    </Button>
  );
}

function guidedStartAction(period: BillingPeriod, plan: CurrentPlan, guided: Billing | null, settingUp: SettingUpState) {
  if (guided) return manage;
  if (plan === "premium") return <AskAboutGuidedStart />;
  return settingUp ? <SettingUp state={settingUp} /> : <GuidedStartCta period={period} />;
}

function GuidedStartCard({ period, plan, guided, settingUp }: { period: BillingPeriod; plan: CurrentPlan; guided: Billing | null; settingUp: SettingUpState }) {
  useLanguage();
  return (
    <PlanCard
      featured
      current={guided !== null}
      name={GUIDED_START.name}
      audience={GUIDED_START.audience}
      price={
        <div data-testid="guided-start-price">
          <p className="flex items-end gap-2">
            <span className="text-4xl font-bold text-foreground">{GUIDED_START.price}</span>{" "}
            <span className="pb-0.5 text-sm text-muted-foreground">{GUIDED_START.unit}</span>
          </p>{" "}
          <GuidedStartTerm guided={guided} />
        </div>
      }
      badge={GUIDED_START.guarantee}
      action={guidedStartAction(period, plan, guided, settingUp)}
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
  useLanguage();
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
          <Trans>Book a 15-min call</Trans> <span aria-hidden="true">→</span>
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
      <Trans>Questions?</Trans>
      {pending ? (
        <span className="inline-flex min-h-10 items-center gap-1 font-semibold text-muted-foreground">
          <Trans>Ask us</Trans> <span aria-hidden="true">→</span>
        </span>
      ) : visible ? (
        <Link to={SUPPORT_PATH} className={QUESTION_LINK}>
          <Trans>Ask us</Trans> <span aria-hidden="true">→</span>
        </Link>
      ) : (
        <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Pricing question")}`} className={QUESTION_LINK}>
          <Trans>Ask us</Trans> <span aria-hidden="true">→</span>
        </a>
      )}
    </p>
  );
}

export function PlansSection() {
  useLanguage();
  const { search } = useLocation();
  const { user } = useAuth();
  const params = new URLSearchParams(search);
  const subscribed = params.get("subscribed") === "1";
  const { plan, billing, settingUp } = useCurrentPlan(user?.id, subscribed);
  const boughtGuidedStart = subscribed && params.get("plan") === "guided_start";
  // The period lives in the URL, so refresh, back and a shared link keep it.
  const [searchParams, setSearchParams] = useSearchParams();
  const period = periodFromSearch(`?${searchParams.toString()}`);
  const setPeriod = (next: BillingPeriod) =>
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("period", next);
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
              t`Thank you for starting Guided start. The founder will email you to book your first session.`
            ) : (
              <>
                <Trans>Thank you for subscribing.</Trans>{" "}
                <ManageSubscription label={t`Manage or cancel your subscription`} />
                .
              </>
            )}
          </p>
        )}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-y-0">
          <FreeCard plan={plan} />
          <SubscriptionCard period={period} plan={plan} billing={billing} settingUp={settingUp} onPeriodChange={setPeriod} />
          <GuidedStartCard period={period} plan={plan} guided={billing?.guided ? billing : null} settingUp={settingUp} />
        </div>
        <CustomStrip />
        <QuestionsLine />
        <div className="mx-auto mt-8 max-w-3xl space-y-2 text-center text-xs text-muted-foreground">
          <p>* {HOURS_FOOTNOTE}</p>
          <p>** {GUARANTEE_FOOTNOTE}</p>
          <p>{VAT_NOTE}</p>
        </div>
      </div>
    </section>
  );
}
