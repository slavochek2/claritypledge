/**
 * Host-pinned AND protocol-pinned check for a Stripe payment link. Host alone lets a
 * non-special scheme (`javascript://buy.stripe.com/...`, `data://buy.stripe.com`) parse an
 * authority and pass the host check. `.claude/rules/src.md` requires both checks together.
 */
export function isStripeLink(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.host === "buy.stripe.com" && parsed.protocol === "https:";
  } catch {
    return false;
  }
}
