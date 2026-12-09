// Live links are pasted here before deploy (spec Pre-deploy Checklist); the env vars are the
// test-mode override only (P954). Empty = the button fails loud.
export const SUBSCRIPTION_MONTHLY_URL: string = import.meta.env.VITE_STRIPE_SUBSCRIPTION_MONTHLY_URL ?? "";
export const SUBSCRIPTION_YEARLY_URL: string = import.meta.env.VITE_STRIPE_SUBSCRIPTION_YEARLY_URL ?? "";

export type BillingPeriod = "monthly" | "yearly";

/** "yearly" only when the address says `?period=yearly`; anything else is monthly. */
export function periodFromSearch(search: string): BillingPeriod {
  return new URLSearchParams(search).get("period") === "yearly" ? "yearly" : "monthly";
}

/**
 * The Stripe link for a signed-in buyer, carrying their profile id as `client_reference_id`.
 * Nothing reads it yet (no webhook until the enforcement spec); the founder matches payments by hand.
 */
export function checkoutHref(base: string, profileId: string | null): string {
  if (!profileId) return base;
  const url = new URL(base);
  url.searchParams.set("client_reference_id", profileId);
  return url.toString();
}

/** Sign-in that returns to /pricing with the chosen period kept. */
export function signInHref(period: BillingPeriod): string {
  return "/login?redirect=" + encodeURIComponent(period === "yearly" ? "/pricing?period=yearly" : "/pricing");
}

export interface PlanCopy {
  name: string;
  outcome: string;
  items: string[];
}

// [FOUNDER DECISION at UAT: card copy]
export const FREE_PLAN: PlanCopy & { price: string } = {
  name: "Free",
  price: "$0",
  outcome: "Talk one-on-one with anyone, free.",
  items: [
    "One-on-one calls, up to 60 minutes each",
    "2 hours of transcription a month",
    "50 Mirror agent replies a month",
  ],
};

export const SUBSCRIPTION_PLAN: PlanCopy & {
  prices: Record<BillingPeriod, { amount: string; unit: string; small?: string }>;
  note: string;
} = {
  name: "Subscription",
  outcome: "Host your own group calls and events.",
  items: [
    "Group calls of up to 8 people",
    "Online event meetings of up to 20 people",
    "Recording",
    "20 hours of transcription a month, counted per microphone (a one-hour call with four microphones uses four hours)",
    "300 Mirror agent replies a month",
    "Your guests join free",
  ],
  prices: {
    monthly: { amount: "$29", unit: " a month" },
    yearly: { amount: "$290", unit: " a year", small: "two months free" },
  },
  note: "Prices exclude VAT. Cancel any time.",
};

export const CUSTOM_PLAN: PlanCopy & { priceLine: string } = {
  name: "Custom offer",
  outcome: "Clarity for your whole company.",
  priceLine: "Priced for your company",
  items: [
    "Integration with the tools you already use",
    "Training and coaching for your teams",
    "Certification and governance",
  ],
};
