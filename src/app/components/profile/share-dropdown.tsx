import { useLanguage } from "@/i18n/use-language";
import { t } from "@lingui/core/macro";
import { ExportCertificate } from "./export-certificate";
import { PLEDGE_TEXT } from "@/app/content/pledge-text";
import { CertificateShare } from "@/app/components/shared/certificate-share";

interface ShareDropdownProps {
  profileUrl: string;
  profileName: string;
  slug: string;
  role?: string;
  signedAt: string;
  acceptanceCount: number;
  avatarColor?: string;
}

export function ShareDropdown({
  profileUrl,
  profileName,
  slug,
  role,
  signedAt,
  acceptanceCount,
  avatarColor,
}: ShareDropdownProps) {
  useLanguage();
  const linkedInPostText = t`I signed the Clarity Pledge - a public commitment to clear communication.

YOUR RIGHT: ${PLEDGE_TEXT.yourRight.text}

MY PROMISE: ${PLEDGE_TEXT.myPromise.text}

See my pledge: ${profileUrl}

#ClarityPledge #Communication #Leadership`;

  const emailInvite = () => {
    const firstName = profileName.split(" ")[0] as string; // split always yields a first part
    return {
      subject: t`${profileName} invited you to accept their Clarity Pledge`,
      body: t`Hi,

I signed the Clarity Pledge - a public commitment to prevent dangerous misunderstandings through clear communication.

I'd be honored if you'd accept my pledge:
${profileUrl}

The Clarity Pledge means I commit to:
• Giving you an honest number (0 to 10) for how well I understand you
• Accepting the lower of our two numbers as the real measure
• Welcoming your correction without judgment

Learn more at claritypledge.com

Best,
${firstName}`,
    };
  };

  return (
    <CertificateShare
      url={profileUrl}
      postText={linkedInPostText}
      fileName={`clarity-pledge-${slug}.png`}
      emailInvite={emailInvite}
      certificate={(ref) => (
        <ExportCertificate
          ref={ref}
          name={profileName}
          role={role}
          signedAt={signedAt}
          slug={slug}
          acceptanceCount={acceptanceCount}
          avatarColor={avatarColor}
        />
      )}
    />
  );
}
