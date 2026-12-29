/** The buy button of a plan (P1822, P1894): signed in, it opens Stripe; signed out, it leads through sign-in first. */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "@/auth";
import { Button } from "@/components/ui/button";
import { createCheckoutUrl, type CheckoutResult, type Purchase } from "@/app/data/checkout-service";
import { ManageSubscription } from "./manage-subscription";
import { ASK_GUIDED_START_HREF, OPEN_CHECKOUT_PARAM, PLAN_BUTTON, signInHref, type BillingPeriod, type CheckoutMark } from "./plans-config";

interface CheckoutCtaProps {
  /** What the card shows; the server refuses unless Stripe's price is the same. */
  purchase: Purchase;
  /** The mark in the address that opens this plan's checkout after sign-in. */
  mark: CheckoutMark;
  /** The period on the page, kept through sign-in. */
  period: BillingPeriod;
  label: string;
  variant: "default" | "outline";
  testId: string;
  /** Called on every start, for tracking. */
  onOpen: (destination: "stripe" | "sign-in") => void;
}

type Outcome = Exclude<CheckoutResult["kind"], "url">;

function CheckoutMessage({ outcome, mark }: { outcome: Outcome; mark: CheckoutMark }) {
  useLanguage();
  if (outcome === "already_premium") {
    // Guided start brings its own Premium, so a member asks for it instead of paying for two.
    return mark === "guided_start" ? (
      <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="plan-already-premium">
        <Trans>You're already on Premium.{" "}
        <a href={ASK_GUIDED_START_HREF} className="text-blue-700 underline">Ask us to add Guided start</a></Trans>
      </p>
    ) : (
      <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="plan-already-premium">
        <Trans>You're already on Premium.</Trans>{" "}
        <ManageSubscription label={t`Manage your subscription`} />
      </p>
    );
  }
  if (outcome === "price_changed") {
    return (
      <p role="alert" className="mt-2 text-sm text-destructive" data-testid="plan-checkout-price-changed">
        <Trans>The price has changed.</Trans>{" "}
        <button type="button" className="rounded-sm font-medium underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600" onClick={() => window.location.reload()}><Trans>Reload the page.</Trans></button>
      </p>
    );
  }
  return (
    <p role="alert" className="mt-2 text-sm text-destructive" data-testid="plan-checkout-error">
      <Trans>Checkout didn't open. Please try again.</Trans>
    </p>
  );
}

/**
 * P1822 D2: a signed-in buyer's checkout is created on the server for their own account, so the buyer cannot be
 * changed from the address bar. No fallback to a Payment Link: that is the weakness this replaces.
 */
function SignedInCheckout({ purchase, mark, label, variant, testId, onOpen }: CheckoutCtaProps) {
  useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const openNow = searchParams.get(OPEN_CHECKOUT_PARAM) === mark;
  const opened = useRef(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    // The browser's Back from Stripe can restore this page as it was left, with the button still busy.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      shown.current = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  const start = async () => {
    onOpen("stripe");
    setBusy(true);
    setOutcome(null);
    const result = await createCheckoutUrl(purchase);
    // The buyer switched period (or left) while Stripe was answering: that checkout is no longer what they see.
    if (!shown.current) return;
    if (result.kind === "url") {
      window.location.assign(result.url);
      return;
    }
    setBusy(false);
    setOutcome(result.kind);
  };
  // Back from sign-in: finish the click the buyer already made. The mark leaves the address first, so Back from Stripe,
  // a refresh or a copied link does not open checkout again.
  useEffect(() => {
    if (!openNow || opened.current) return;
    opened.current = true;
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.delete(OPEN_CHECKOUT_PARAM);
        return params;
      },
      { replace: true },
    );
    void start();
  });
  return (
    <div className="w-full">
      <Button variant={variant} className={PLAN_BUTTON} onClick={start} disabled={busy} data-testid={testId}>
        {busy ? t`Opening checkout…` : label}
      </Button>
      {outcome && <CheckoutMessage outcome={outcome} mark={mark} />}
    </div>
  );
}

export function CheckoutCta(props: CheckoutCtaProps) {
  const { user } = useAuth();
  if (user) return <SignedInCheckout {...props} />;
  return (
    <Button asChild variant={props.variant} className={PLAN_BUTTON}>
      <Link to={signInHref(props.period, props.mark)} data-testid={props.testId} onClick={() => props.onOpen("sign-in")}>
        {props.label}
      </Link>
    </Button>
  );
}
