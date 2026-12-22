// Live links are pasted here before deploy (spec Pre-deploy Checklist); the env vars are the
// test-mode override only (P954). Live Premium links created 2026-12-10.
export const SUBSCRIPTION_MONTHLY_URL: string = import.meta.env.VITE_STRIPE_SUBSCRIPTION_MONTHLY_URL ?? "https://buy.stripe.com/6oU28r81r2OjefVaGo1Jm0b";
export const SUBSCRIPTION_YEARLY_URL: string = import.meta.env.VITE_STRIPE_SUBSCRIPTION_YEARLY_URL ?? "https://buy.stripe.com/4gMfZh3Lb9cHefVaGo1Jm0c";

/** Stripe customer portal: subscribers sign in with their email to manage or cancel. */
export const CUSTOMER_PORTAL_URL = "https://billing.stripe.com/p/login/aFafZh2H7ex1go3g0I1Jm00";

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

/** One comparison row. Free and Premium list the same rows in the same order. */
export interface PlanRow {
  label: string;
  /** true = included, false = not included, string = the allowance. */
  free: string | boolean;
  subscription: string | boolean;
  footnote?: boolean;
  /** A short second line saying what the row is. */
  note?: string;
}

// Founder-approved copy (P1794, P1841). One group-call limit (P1827); calls capped at the server's 3 hours (P1787).
export const PLAN_ROWS: PlanRow[] = [
  { label: "Meeting duration", free: "up to 45 min", subscription: "up to 3 hours" },
  { label: "Group calls", free: false, subscription: "up to 30 people" },
  { label: "Video recording", free: false, subscription: true },
  { label: "Audio transcription", free: "2 h/mo", subscription: "20 h/mo", footnote: true },
  {
    label: "Mirror agent messages",
    free: "50/mo",
    subscription: "500/mo",
    note: "an AI that helps you put your thinking into words",
  },
  { label: "Priority support", free: false, subscription: true },
  { label: "Letters, canvas, groups, events", free: true, subscription: true },
];

export const FREE_PLAN = {
  name: "Free",
  audience: "For short one-on-one calls",
  price: "$0",
};

export const SUBSCRIPTION_PLAN: {
  name: string;
  audience: string;
  prices: Record<BillingPeriod, { amount: string; unit: string; note?: string }>;
} = {
  name: "Premium",
  audience: "Keep going after Guided start",
  prices: {
    monthly: { amount: "$29", unit: "/month" },
    yearly: { amount: "$290", unit: "/year", note: "about $24 a month" },
  },
};

export const CUSTOM_PLAN = {
  name: "Custom",
  audience: "For companies training whole teams",
  items: ["Training", "Coaching", "Custom features and integrations", "Certification"],
};

// Live link created 2026-12-17; the env var is the test-mode override (P954).
export const GUIDED_START_URL: string = import.meta.env.VITE_STRIPE_GUIDED_START_URL ?? "https://buy.stripe.com/14A3cv3Lb88D0p55m41Jm0d";

// Founder-approved copy (P1866; sessions and refund rule changed by P1878; what you get, P1881).
export const GUIDED_START = {
  name: "Guided start",
  audience: "For leaders of high-stakes meetings",
  price: "$1,200",
  duration: "for 3 months",
  /** Not a feature row: the plan it contains, said once above the rows. */
  includes: "Everything in Premium included",
  rows: [
    {
      label: "Sessions with the founder",
      value: "6 x 60 min",
      note: "For you and your team (up to 6 people), to use within 3 months. Make checking understanding your team's habit: get past the awkward start, and see why it pays off for each of you and for the team.",
      wideNote: true,
    },
    { label: "All course material", value: true, note: "to read before and after" },
    { label: "Questions by text between sessions", value: true },
  ],
  cta: "Work with the founder",
  guarantee: "100% money-back guarantee",
};

/** The guarantee's conditions, under the plans. The page marks them † because * already marks the transcription note (P1881). */
export const GUARANTEE_FOOTNOTE = "Full refund if you ask before your second session, within 3 months of purchase.";

export const YEARLY_BADGE = "2 months free";
export const TRANSCRIPTION_FOOTNOTE =
  "Transcription is counted per microphone: a one-hour call with four microphones uses four hours.";
export const SUBSCRIBE_NOTE = "Cancel any time. Your guests join free, up to 30.";
export const VAT_NOTE =
  "Prices exclude VAT. VAT is calculated at checkout based on your location; EU businesses can enter a VAT ID for reverse charge.";
