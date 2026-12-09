/**
 * Host-pinned AND protocol-pinned check for a Stripe payment link. Host alone lets a
 * non-special scheme (`javascript://buy.stripe.com/...`, `data://buy.stripe.com`) parse an
 * authority and pass the host check. `.claude/rules/src.md` requires both checks together.
 * A link also needs a slug: the bare host is Stripe's 404, not a checkout.
 */
export function isStripeLink(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.host === "buy.stripe.com" && parsed.protocol === "https:" && parsed.pathname.replace(/\/+$/, "").length > 1;
  } catch {
    return false;
  }
}
