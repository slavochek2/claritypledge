import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";
import { LanguageSelect } from "@/i18n/language-select";
import { analytics } from "@/lib/mixpanel";
import { EVENTS_NAV_TO, NAV_LINKS } from "./nav-links";
import { FOOTER_SOCIAL_LINKS } from "./social-links";

export function ClarityFooter() {
  useLanguage();
  return (
    <footer className="border-t border-border bg-muted/30 py-12 px-4">
      <div className="container mx-auto max-w-6xl">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8">
          {/* Navigation */}
          <div>
            <h3 className="text-lg font-bold mb-3"><Trans>Explore</Trans></h3>
            <div className="space-y-2">
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  className="block text-base text-muted-foreground hover:text-foreground transition-colors"
                  onClick={
                    link.to === EVENTS_NAV_TO
                      ? () => analytics.track('org_events_nav_clicked', { source: 'footer' })
                      : undefined
                  }
                >
                  {link.label}
                </Link>
              ))}
              <a
                href="https://blog.claritypledge.com"
                className="block text-base text-muted-foreground hover:text-foreground transition-colors"
              >
                <Trans>Blog</Trans>
              </a>
            </div>
          </div>

          {/* Legal */}
          <div>
            <h3 className="text-lg font-bold mb-3"><Trans>Legal</Trans></h3>
            <div className="space-y-2">
              <Link
                to="/privacy-policy"
                className="block text-base text-muted-foreground hover:text-foreground transition-colors"
              >
                <Trans>Privacy Policy</Trans>
              </Link>
              <Link
                to="/terms-of-service"
                className="block text-base text-muted-foreground hover:text-foreground transition-colors"
              >
                <Trans>Terms of Service</Trans>
              </Link>
            </div>
          </div>
        </div>

        {/* Copyright + Social */}
        <div className="flex flex-col items-center gap-4 pt-8 border-t border-border">
          <LanguageSelect place="footer" />
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
            {FOOTER_SOCIAL_LINKS.map((social) => {
              const Icon = social.icon;
              return (
                <a
                  key={social.key}
                  href={social.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={social.label}
                  className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Icon className="w-4 h-4" />
                  {social.label}
                </a>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            © <Trans>{new Date().getFullYear()} ClarityPledge</Trans>
          </p>
        </div>
      </div>
    </footer>
  );
}
