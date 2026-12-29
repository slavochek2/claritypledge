import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon, CopyIcon, LinkedinIcon, LinkIcon, MailIcon } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** The blue "Share" button that opens a share menu. */
export function ShareMenuTrigger({ className }: { className: string }) {
  return (
    <DropdownMenuTrigger asChild>
      <button className={className}>
        <LinkIcon className="w-4 h-4" />
        <Trans>Share</Trans>
        <ChevronDownIcon className="w-4 h-4" />
      </button>
    </DropdownMenuTrigger>
  );
}

export function CopyLinkMenuItem({ copied, onClick }: { copied: boolean; onClick: () => void }) {
  useLanguage();
  return (
    <DropdownMenuItem onClick={onClick} className="cursor-pointer py-3">
      <div className="flex items-start gap-3">
        {copied ? (
          <CheckIcon className="w-4 h-4 text-green-600 mt-0.5" />
        ) : (
          <CopyIcon className="w-4 h-4 text-muted-foreground mt-0.5" />
        )}
        <div>
          <p className="font-medium">{copied ? t`Copied!` : t`Copy Link`}</p>
          <p className="text-xs text-muted-foreground"><Trans>Share anywhere</Trans></p>
        </div>
      </div>
    </DropdownMenuItem>
  );
}

export function LinkedInMenuItem({ onClick, description }: { onClick: () => void; description: ReactNode }) {
  return (
    <DropdownMenuItem onClick={onClick} className="cursor-pointer py-3">
      <div className="flex items-start gap-3">
        <LinkedinIcon className="w-4 h-4 text-[#0A66C2] mt-0.5" />
        <div>
          <p className="font-medium"><Trans>Share on LinkedIn</Trans></p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>
    </DropdownMenuItem>
  );
}

export function EmailInviteMenuItem({ onClick }: { onClick: () => void }) {
  return (
    <DropdownMenuItem onClick={onClick} className="cursor-pointer py-3">
      <div className="flex items-start gap-3">
        <MailIcon className="w-4 h-4 text-green-600 mt-0.5" />
        <div>
          <p className="font-medium"><Trans>Invite by Email</Trans></p>
          <p className="text-xs text-muted-foreground"><Trans>Send personal invite</Trans></p>
        </div>
      </div>
    </DropdownMenuItem>
  );
}
