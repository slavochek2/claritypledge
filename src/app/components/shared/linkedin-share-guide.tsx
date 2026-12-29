import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { CheckIcon, CopyIcon, DownloadIcon, LinkedinIcon, LoaderIcon, XIcon } from 'lucide-react';

interface LinkedInShareGuideProps {
  postText: string;
  isExporting: boolean;
  textCopied: boolean;
  onClose: () => void;
  onDownload: () => void;
  onCopyText: () => void;
  onOpenLinkedIn: () => void;
}

function GuideStep({ number, title, children }: { number: number; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex-shrink-0 w-7 h-7 rounded-full bg-[#0A66C2] text-white text-sm font-medium flex items-center justify-center">
        {number}
      </span>
      <div className="flex-1">
        <p className="text-sm font-medium text-foreground mb-2">{title}</p>
        {children}
      </div>
    </div>
  );
}

/** LinkedIn Share Guide Modal: download the certificate, copy the text, open LinkedIn. */
export function LinkedInShareGuide({
  postText,
  isExporting,
  textCopied,
  onClose,
  onDownload,
  onCopyText,
  onOpenLinkedIn,
}: LinkedInShareGuideProps) {
  useLanguage();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm"
        onClick={onClose}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
        role="button"
        tabIndex={0}
        aria-label={t`Close dialog`}
      />

      {/* Modal */}
      <div className="relative bg-card border border-border rounded-xl shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-card border-b border-border px-6 py-4 flex items-center justify-between">
          <h3 className="font-semibold text-foreground flex items-center gap-2">
            <LinkedinIcon className="w-5 h-5 text-[#0A66C2]" />
            <Trans>Share on LinkedIn</Trans>
          </h3>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted/50 transition-colors"
            aria-label={t`Close dialog`}
          >
            <XIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {/* Step 1: Download Certificate */}
          <GuideStep number={1} title={<Trans>Download your certificate</Trans>}>
            <button
              onClick={onDownload}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-background border border-border rounded-md hover:bg-muted/50 transition-colors disabled:opacity-50"
            >
              {isExporting ? (
                <LoaderIcon className="w-4 h-4 animate-spin" />
              ) : (
                <DownloadIcon className="w-4 h-4" />
              )}
              {isExporting ? t`Generating...` : t`Download Certificate`}
            </button>
          </GuideStep>

          {/* Step 2: Copy Text */}
          <GuideStep number={2} title={<Trans>Copy the suggested text</Trans>}>
            <div className="bg-muted/50 border border-border rounded-md p-3 text-sm text-muted-foreground whitespace-pre-line mb-3 max-h-40 overflow-y-auto">
              {postText}
            </div>
            <button
              onClick={onCopyText}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-background border border-border rounded-md hover:bg-muted/50 transition-colors"
            >
              {textCopied ? (
                <CheckIcon className="w-4 h-4 text-green-600" />
              ) : (
                <CopyIcon className="w-4 h-4" />
              )}
              {textCopied ? t`Copied!` : t`Copy Text`}
            </button>
          </GuideStep>

          {/* Step 3: Open LinkedIn */}
          <GuideStep number={3} title={<Trans>Open LinkedIn and create a post</Trans>}>
            <button
              onClick={onOpenLinkedIn}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-[#0A66C2] text-white rounded-md hover:bg-[#0A66C2]/90 transition-colors"
            >
              <LinkedinIcon className="w-4 h-4" />
              <Trans>Open LinkedIn</Trans>
            </button>
            <p className="text-xs text-muted-foreground mt-2">
              <Trans>Paste the text and attach your certificate image</Trans>
            </p>
          </GuideStep>
        </div>
      </div>
    </div>
  );
}
