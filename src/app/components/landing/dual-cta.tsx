import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Link } from "react-router-dom";
import { MicIcon } from "lucide-react";
import { useAuth } from "@/auth";

interface DualCTAProps {
  /** Size variant for the primary button - "hero" for hero sections (larger), "section" for content sections (smaller) */
  size?: "section" | "hero";
  /** Additional CSS classes for the container */
  className?: string;
  /** Reverse the hierarchy: "Take the Pledge" becomes primary, "Start a Clarity Session" becomes secondary */
  reversed?: boolean;
}

/**
 * Reusable dual CTA component used across landing pages.
 * Default: Primary = "Start a Clarity Session", Secondary = "Take the Pledge"
 * Reversed: Primary = "Take the Pledge", Secondary = "Start a Clarity Session"
 *
 * P396: "Start a Clarity Session" links to /signup for non-logged-in users
 * (hosting requires an account), and to /live for verified users.
 */
export function DualCTA({ size = "section", className = "", reversed = false }: DualCTAProps) {
  useLanguage();
  const { user } = useAuth();
  const canHost = !!user?.isVerified;
  const liveTarget = canHost ? "/live" : "/signup";

  const buttonClasses =
    size === "hero"
      ? "text-xl px-12 py-8"
      : "text-base sm:text-lg px-8 py-4 sm:px-10 sm:py-6";

  if (reversed) {
    return (
      <div className={`flex flex-col items-center gap-3 ${className}`}>
        <Link
          to="/sign-pledge"
          className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-blue-500 hover:bg-blue-700 text-white font-semibold h-auto shadow-lg shadow-blue-500/20 hover:shadow-xl hover:shadow-blue-500/30 transition-all ${buttonClasses}`}
        >
          <Trans>Take the Pledge</Trans>
        </Link>
        <p className="text-muted-foreground">
          <Trans>or{" "}
          <Link
            to={liveTarget}
            title={t`Start a live clarity session`}
            className="text-blue-500 hover:text-blue-600 underline underline-offset-4"
          >
            Start a Clarity Session
          </Link></Trans>
        </p>
      </div>
    );
  }

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`}>
      <Link
        to={liveTarget}
        title={t`Start a live clarity session`}
        className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-blue-500 hover:bg-blue-700 text-white font-semibold h-auto shadow-lg shadow-blue-500/20 hover:shadow-xl hover:shadow-blue-500/30 transition-all ${buttonClasses}`}
      >
        <MicIcon className="w-5 h-5" />
        <Trans>Start a Clarity Session</Trans>
      </Link>
      {!canHost && (
        <p className="text-xs text-muted-foreground/70"><Trans>Free account required to host</Trans></p>
      )}
      <p className="text-muted-foreground">
        <Trans>or{" "}
        <Link
          to="/sign-pledge"
          className="text-blue-500 hover:text-blue-600 underline underline-offset-4"
        >
          Take the Pledge
        </Link></Trans>
      </p>
    </div>
  );
}
