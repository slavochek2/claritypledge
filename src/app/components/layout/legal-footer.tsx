/**
 * @file legal-footer.tsx
 * @description Footer component displaying copyright and links to legal pages.
 * Legal entity disclosure (TechSalesBox OÜ) is in Privacy Policy and Terms of Service.
 */
import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";
import { LanguageSelect } from "@/i18n/language-select";
import { GithubIcon } from "lucide-react";

export function LegalFooter() {
  return (
    <footer className="border-t border-border py-8 mt-16">
      <div className="container mx-auto px-4 text-center text-sm text-muted-foreground">
        <LanguageSelect place="footer" className="mb-4" />
        <p className="mt-2">
          <Link to="/privacy-policy" className="hover:text-blue-600"><Trans>Privacy Policy</Trans></Link>
          {" · "}
          <Link to="/terms-of-service" className="hover:text-blue-600"><Trans>Terms of Service</Trans></Link>
        </p>
        <p className="mt-3">
          <a
            href="https://github.com/slavochek2/claritypledge"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors"
          >
            <GithubIcon className="w-3.5 h-3.5" />
            <Trans>Open Source (AGPL-3.0)</Trans>
          </a>
        </p>
        <p className="mt-2">
          <Trans>© 2026 ClarityPledge</Trans>
        </p>
      </div>
    </footer>
  );
}
