import type { ReactNode, Ref } from 'react';
import { useLanguage } from '@/i18n/use-language';
import { useCertificateShare } from './use-certificate-share';
import { CertificateShareControls } from './certificate-share-controls';
import { LinkedInShareGuide } from './linkedin-share-guide';

interface CertificateShareProps {
  /** The page being shared. */
  url: string;
  /** The suggested LinkedIn post. */
  postText: string;
  /** File name of the downloaded certificate image. */
  fileName: string;
  /** The email invitation, built when it is asked for. */
  emailInvite: () => { subject: string; body: string };
  /** The certificate drawn off-screen; `ref` is what the image is taken from. */
  certificate: (ref: Ref<HTMLDivElement>) => ReactNode;
}

/** "Download Image", the share menu, the LinkedIn guide and the off-screen certificate they export. */
export function CertificateShare({ url, postText, fileName, emailInvite, certificate }: CertificateShareProps) {
  useLanguage();
  const {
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
  } = useCertificateShare({ url, postText, fileName });

  const handleEmailInvite = () => {
    const invite = emailInvite();
    const subject = encodeURIComponent(invite.subject);
    const body = encodeURIComponent(invite.body);
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  return (
    <>
      <CertificateShareControls
        isExporting={isExporting}
        copied={copied}
        onDownload={handleDownloadCertificate}
        onCopyLink={handleCopyLink}
        onOpenLinkedInGuide={() => setShowLinkedInGuide(true)}
        onEmailInvite={handleEmailInvite}
      />

      {/* LinkedIn Share Guide Modal */}
      {showLinkedInGuide && (
        <LinkedInShareGuide
          postText={postText}
          isExporting={isExporting}
          textCopied={linkedInTextCopied}
          onClose={() => setShowLinkedInGuide(false)}
          onDownload={handleDownloadCertificate}
          onCopyText={handleCopyLinkedInText}
          onOpenLinkedIn={shareOnLinkedIn}
        />
      )}

      {/* Hidden certificate for export - rendered off-screen */}
      <div
        style={{ position: 'absolute', left: '-9999px', top: '-9999px' }}
        aria-hidden="true"
      >
        {certificate(exportRef)}
      </div>
    </>
  );
}
