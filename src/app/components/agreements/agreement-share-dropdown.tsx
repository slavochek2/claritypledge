import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { ExportAgreementCertificate } from './export-agreement-certificate';
import type { AgreementVersion } from '@/app/content/agreement-versions';
import { CertificateShare } from '@/app/components/shared/certificate-share';

interface AgreementShareDropdownProps {
  agreementUrl: string;
  agreementId: string;
  displayId?: string;
  creatorName: string;
  partnerName: string;
  partnerSignedAt: string;
  termsText?: string;
  agreementVersion?: AgreementVersion;  // P857: forwarded to the export certificate
  currentUserName: string;
}

export function AgreementShareDropdown({
  agreementUrl,
  agreementId,
  displayId,
  creatorName,
  partnerName,
  termsText,
  agreementVersion,
  currentUserName,
}: AgreementShareDropdownProps) {
  useLanguage();
  const linkedInPostText = t`We made a Clarity Partner Agreement — a mutual commitment to clarity in our communication.

${creatorName} and ${partnerName} agree to mirror back what we understood before responding, withhold judgment, and explain when we can't.

See our agreement: ${agreementUrl}

#ClarityPledge #Communication #Partnership`;

  const emailInvite = () => {
    const firstName = currentUserName.split(' ')[0] as string; // split always yields a first part
    return {
      subject: t`${currentUserName} wants to share a Clarity Partner Agreement`,
      body: t`Hi,

${creatorName} and ${partnerName} made a Clarity Partner Agreement — a mutual commitment to clear communication.

We agreed to:
• Mirror back what we understood before responding
• Withhold judgment or criticism during mirroring
• Explain when we can't keep this promise in the moment

See our agreement: ${agreementUrl}

Learn more at claritypledge.com

Best,
${firstName}`,
    };
  };

  return (
    <CertificateShare
      url={agreementUrl}
      postText={linkedInPostText}
      fileName={`clarity-agreement-${displayId || agreementId.slice(0, 8)}.png`}
      emailInvite={emailInvite}
      certificate={(ref) => (
        <ExportAgreementCertificate
          ref={ref}
          creatorName={creatorName}
          partnerName={partnerName}
          termsText={termsText}
          agreementVersion={agreementVersion}
        />
      )}
    />
  );
}
