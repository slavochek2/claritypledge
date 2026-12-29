/** Opens the member's own subscription page at Stripe (P1894 D14): their ClarityPledge login is enough, no email or code again. */
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { createPortalUrl } from "@/app/data/checkout-service";
import { CUSTOMER_PORTAL_URL, PLAN_BUTTON } from "./plans-config";

/** `label` makes it a link inside a sentence; without it, it is the plan card's button. */
export function ManageSubscription({ label, onOpen }: { label?: string; onOpen?: () => void }) {
  useLanguage();
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    // The browser's Back from Stripe can restore this page as it was left, still busy.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) setState("idle"); };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      shown.current = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  const open = async () => {
    onOpen?.();
    setState("busy");
    const url = await createPortalUrl();
    if (!shown.current) return; // they went to another page meanwhile
    if (url) window.location.assign(url);
    else setState("failed");
  };
  const busy = state === "busy";
  // Stripe's own sign-in still works when our server cannot open the page.
  const failed = state === "failed" && (
    <span role="alert" className={label ? "" : "mt-2 block text-sm text-destructive"} data-testid="plan-manage-error">
      {label ? " " : ""}<Trans>That didn't open.{" "}
      <a href={CUSTOMER_PORTAL_URL} rel="noopener noreferrer" className="font-medium underline">Open it with your email</a></Trans>
    </span>
  );
  if (label) {
    return (
      <>
        <button type="button" onClick={open} disabled={busy} data-testid="plan-manage-link" className="rounded-sm font-medium underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
          {busy ? t`Opening…` : label}
        </button>
        {failed}
      </>
    );
  }
  return (
    <div className="w-full">
      <Button variant="outline" className={PLAN_BUTTON} onClick={open} disabled={busy} data-testid="plan-manage-cta">
        {busy ? t`Opening…` : t`Manage subscription`}
      </Button>
      {failed}
    </div>
  );
}
