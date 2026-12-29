import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";

/** P1828: the phone header's visible "Log in", the counterpart of the desktop header link (P856).
 *  A text link, not a button: the blue primary CTA stays inside the menu. Same target as desktop. */
export function MobileHeaderLogin({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <Link
      to="/login"
      data-testid="mobile-header-login"
      className="flex min-h-10 shrink-0 items-center whitespace-nowrap px-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Trans>Log in</Trans>
    </Link>
  );
}
