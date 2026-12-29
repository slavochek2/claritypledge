/**
 * @file profile-role-line.tsx
 * @description The role and LinkedIn link under a profile's name. Moved verbatim out of profile-page-v2.tsx (P1556),
 * which is over its size limit and may not grow; the one change is the link passing through safeLinkHref, as every
 * new user-controlled href must (.claude/rules/src.md). A stored URL with no scheme ("linkedin.com/in/x") gets https://
 * first, so it keeps working as it did before the move.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { safeLinkHref } from '@/app/prototypes/events/location-utils';

const LinkedInBrandIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 01-2.063-2.065 2.064 2.064 0 112.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
  </svg>
);

export function ProfileRoleLine({ name, role, linkedinUrl }: { name: string; role?: string | null; linkedinUrl?: string | null }) {
  useLanguage();
  if (!role && !linkedinUrl) return null;
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {/* P1938: a long one-word role wraps inside the profile card instead of being cut off. */}
      {role && <p className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{role}</p>}
      {linkedinUrl && (
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <a
                href={safeLinkHref(/^[a-z][a-z0-9+.-]*:/i.test(linkedinUrl) ? linkedinUrl : `https://${linkedinUrl}`)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t`${name}'s LinkedIn profile`}
                className="flex-shrink-0 text-[#0A66C2] opacity-60 hover:opacity-100 transition-opacity"
              >
                <LinkedInBrandIcon size={14} />
              </a>
            </TooltipTrigger>
            <TooltipContent><Trans>Open LinkedIn profile</Trans></TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );
}
