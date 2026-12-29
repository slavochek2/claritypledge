import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { DownloadIcon, LoaderIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent } from '@/components/ui/dropdown-menu';
import { CopyLinkMenuItem, EmailInviteMenuItem, LinkedInMenuItem, ShareMenuTrigger } from './share-menu-items';

interface CertificateShareControlsProps {
  isExporting: boolean;
  copied: boolean;
  onDownload: () => void;
  onCopyLink: () => void;
  onOpenLinkedInGuide: () => void;
  onEmailInvite: () => void;
}

/** The "Download Image" button and the share menu next to a certificate. */
export function CertificateShareControls({
  isExporting,
  copied,
  onDownload,
  onCopyLink,
  onOpenLinkedInGuide,
  onEmailInvite,
}: CertificateShareControlsProps) {
  useLanguage();
  return (
    <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
      {/* Download Image Button */}
      <button
        onClick={onDownload}
        disabled={isExporting}
        className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-border bg-background hover:bg-muted/50 transition-colors text-sm font-medium disabled:opacity-50 w-full sm:w-auto"
        title={t`Download certificate image`}
      >
        {isExporting ? (
          <LoaderIcon className="w-4 h-4 animate-spin" />
        ) : (
          <DownloadIcon className="w-4 h-4" />
        )}
        {isExporting ? t`Exporting...` : t`Download Image`}
      </button>

      {/* Share Dropdown */}
      <DropdownMenu modal={false}>
        <ShareMenuTrigger className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors text-sm font-medium w-full sm:w-auto" />
        <DropdownMenuContent align="end" className="w-56">
          <CopyLinkMenuItem copied={copied} onClick={onCopyLink} />
          <LinkedInMenuItem onClick={onOpenLinkedInGuide} description={<Trans>Post with certificate</Trans>} />
          <EmailInviteMenuItem onClick={onEmailInvite} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
