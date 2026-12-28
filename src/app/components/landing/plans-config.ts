import { SUPPORT_EMAIL } from "@/app/data/support";

/** Stripe customer portal: subscribers sign in with their email to manage or cancel. */
export const CUSTOMER_PORTAL_URL = "https://billing.stripe.com/p/login/aFafZh2H7ex1go3g0I1Jm00";

/** Someone already on Premium asks for Guided start by email: buying it would charge them for Premium twice (P1894 D12). */
export const ASK_GUIDED_START_HREF = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Guided start")}`;

export type BillingPeriod = "monthly" | "yearly";

/** Yearly unless the address says `?period=monthly` (P1894 D3); every link of ours names its period. */
export function periodFromSearch(search: string): BillingPeriod {
  return new URLSearchParams(search).get("period") === "monthly" ? "monthly" : "yearly";
}

/** Marks a return from sign-in: the buyer already pressed the button, so its checkout opens by itself (P1894). */
export const OPEN_CHECKOUT_PARAM = "checkout";
/** Which plan's checkout the mark opens. */
export type CheckoutMark = "1" | "guided_start";

/** Sign-in that returns to /pricing with the chosen period kept and opens checkout. */
export function signInHref(period: BillingPeriod, mark: CheckoutMark): string {
  return "/login?redirect=" + encodeURIComponent(`/pricing?period=${period}&${OPEN_CHECKOUT_PARAM}=${mark}`);
}

/** Size of every plan button; colour and focus ring come from the Button variant (P1568). */
export const PLAN_BUTTON = "h-12 w-full px-6 font-semibold";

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

// Founder-approved copy (P1794, P1841). The limits are P1892's: hours per host, transcription inside them, 14 people in a call.
export const PLAN_ROWS: PlanRow[] = [
  { label: "Meetings each month", free: "5 hours", subscription: "30 hours", footnote: true },
  { label: "Meeting duration", free: "up to 45 min", subscription: "up to 3 hours" },
  { label: "Group calls", free: false, subscription: "up to 14 people" },
  { label: "Breakout rooms", free: false, subscription: true },
  { label: "Video recording", free: false, subscription: true },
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
  audience: "Try it in your next one-on-one",
  price: "$0",
};

/**
 * Premium, priced per host (P1894 D1, D2). `cents` is what one charge costs before VAT: checkout sends it and the server
 * refuses unless Stripe's price is the same. Stripe shows the yearly charge before payment.
 */
export const CURRENCY = "usd";
export const SUBSCRIPTION_PLAN: {
  name: string;
  audience: string;
  prices: Record<BillingPeriod, { cents: number; amount: string; billed: string; switchTo: string }>;
} = {
  name: "Premium",
  audience: "For hosts of group meetings",
  prices: {
    yearly: {
      cents: 99_600,
      amount: "$83",
      billed: "billed annually",
      switchTo: "Switch to annual billing ($83\u00a0/\u00a0month)",
    },
    monthly: {
      cents: 11_900,
      amount: "$119",
      billed: "billed monthly",
      switchTo: "Switch to monthly billing ($119\u00a0/\u00a0month)",
    },
  },
};
export const PRICE_UNIT = "/ month";

export const CUSTOM_PLAN = {
  name: "Custom",
  audience: "For companies training whole teams",
  items: ["Training", "Coaching", "Custom features and integrations", "Certification"],
};

// Founder-approved copy (P1866; sessions and refund rule changed by P1878; what you get, P1881).
export const GUIDED_START = {
  name: "Guided start",
  audience: "Make it normal in your team to admit “I don’t understand”",
  /** The one charge before VAT; checked against Stripe like Premium's. */
  cents: 180_000,
  price: "$600",
  unit: "/ month",
  /** How it is paid, directly under the price and as readable as it (P1894 D4). */
  charge: "paid upfront for 3 months,",
  /** Continues the line above, as readable: it is charged later without another click (P1894 D12). [FOUNDER DECISION: copy] draft */
  then: `then Premium at ${SUBSCRIPTION_PLAN.prices.monthly.amount}\u00a0/\u00a0month until you cancel`,
  /** Not a feature row: the plan it contains, said once above the rows. */
  includes: "Premium for you included",
  rows: [
    {
      label: "Coaching sessions",
      value: "6 x 60 min",
      note: "For you and your team (up to 6 people). Spread them over the 3 months as you like.",
      wideNote: true,
    },
    { label: "All course material", value: true },
    { label: "Questions by text between sessions", value: true },
  ],
  cta: "Work with the founder",
  guarantee: "100% money-back guarantee",
};

/** The guarantee's conditions, under the plans. Marked **; the meeting hours note is *, as its card is read first (founder). */
export const GUARANTEE_FOOTNOTE = "Full refund if you ask before your second session, within 3 months of purchase.";

export const HOURS_FOOTNOTE =
  "Only the host's hours are used. Transcription is included.";
export const VAT_NOTE =
  "Prices exclude VAT. EU businesses can enter a VAT ID at checkout.";
