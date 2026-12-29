import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useState, useRef } from 'react';
import { toast } from 'sonner';
import { toPng } from 'html-to-image';
import { copyToClipboard } from '@/lib/utils';

interface CertificateShareOptions {
  /** The page being shared: copied, and given to LinkedIn. */
  url: string;
  /** The suggested LinkedIn post. */
  postText: string;
  /** File name of the downloaded certificate image. */
  fileName: string;
}

/** State and actions of a shareable certificate: copy the link, post on LinkedIn, download the image. */
export function useCertificateShare({ url, postText, fileName }: CertificateShareOptions) {
  useLanguage();
  const [copied, setCopied] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [showLinkedInGuide, setShowLinkedInGuide] = useState(false);
  const [linkedInTextCopied, setLinkedInTextCopied] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);

  const handleCopyLink = async () => {
    const success = await copyToClipboard(url);
    if (success) {
      setCopied(true);
      toast.success(t`Link copied!`);
      setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(t`Failed to copy link`);
    }
  };

  const shareOnLinkedIn = () => {
    const shareUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`;
    window.open(shareUrl, '_blank', 'noopener,noreferrer');
  };

  const handleCopyLinkedInText = async () => {
    const success = await copyToClipboard(postText);
    if (success) {
      setLinkedInTextCopied(true);
      toast.success(t`Text copied!`);
      setTimeout(() => setLinkedInTextCopied(false), 2000);
    } else {
      toast.error(t`Failed to copy text`);
    }
  };

  const handleDownloadCertificate = async () => {
    if (!exportRef.current) return;

    setIsExporting(true);
    try {
      const dataUrl = await toPng(exportRef.current, {
        pixelRatio: 2,
        cacheBust: true,
      });

      const link = document.createElement('a');
      link.download = fileName;
      link.href = dataUrl;
      link.click();

      toast.success(t`Certificate downloaded!`);
    } catch (error) {
      console.error('Failed to export certificate:', error);
      toast.error(t`Failed to download. Try a screenshot instead.`);
    } finally {
      setIsExporting(false);
    }
  };

  return {
    copied,
    isExporting,
    showLinkedInGuide,
    setShowLinkedInGuide,
    linkedInTextCopied,
    exportRef,
    handleCopyLink,
    shareOnLinkedIn,
    handleCopyLinkedInText,
    handleDownloadCertificate,
  };
}
