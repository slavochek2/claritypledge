import { uiLocale } from "@/i18n/format";
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { GravatarAvatar } from "@/components/ui/gravatar-avatar";
import { QRCodeSVG } from "qrcode.react";
import {
  PLEDGE_VERSIONS,
  CURRENT_PLEDGE_VERSION,
  YourRightTextTailwind,
  MyPromiseTextTailwind,
  ExceptionTextTailwind,
  type PledgeVersion,
} from "@/app/content/pledge-text";
import { ClarityLogoMark } from "@/components/ui/clarity-logo";

interface ProfileCertificateProps {
  name: string;
  email?: string;
  signedAt: string;
  isVerified?: boolean;
  role?: string;
  /** User's avatar color */
  avatarColor?: string;
  /** Direct photo URL for avatar */
  photoUrl?: string;
  /** Show QR code in certificate (for export) */
  showQrCode?: boolean;
  /** Profile URL for QR code */
  profileUrl?: string;
  /** P50: Profile page URL for name link (separate from QR code which links to pledge) */
  nameUrl?: string;
  /** Number of people who accepted the pledge */
  acceptanceCount?: number;
  /** Export mode: shows acceptance count and watermark at bottom */
  exportMode?: boolean;
  /** Pledge version of the signer (pinned). Defaults to the current version. */
  pledgeVersion?: PledgeVersion;
}

/** The signer's name, linked to their profile when there is one. */
function SignerName({ name, nameUrl }: { name: string; nameUrl?: string }) {
  useLanguage();
  if (!nameUrl) return <span className="font-bold">{name}</span>;
  return (
    <a
      href={nameUrl}
      className="font-bold hover:text-blue-600 hover:underline transition-colors"
      title={t`View profile`}
    >
      {name}
    </a>
  );
}

/** "Date" over the day the pledge was signed. */
function SignedDate({ signedAt }: { signedAt: string }) {
  useLanguage();
  return (
    <>
      <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">
        <Trans>Date</Trans>
      </p>
      <p className="text-base font-semibold text-[#1A1A1A] dark:text-foreground">
        {new Date(signedAt).toLocaleDateString(uiLocale(), {
          year: "numeric",
          month: "long",
          day: "numeric",
        })}
      </p>
    </>
  );
}

export function ProfileCertificate({
  name,
  email,
  signedAt,
  role,
  avatarColor = "#0044CC",
  photoUrl,
  showQrCode = false,
  profileUrl,
  nameUrl,
  acceptanceCount = 0,
  exportMode = false,
  pledgeVersion = CURRENT_PLEDGE_VERSION,
}: ProfileCertificateProps) {
  useLanguage();
  // Get the pledge content for this version (fallback to current if invalid)
  const pledgeContent =
    PLEDGE_VERSIONS[pledgeVersion] ?? PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION];
  // v2+ share the extended structure (header, exception sections); v1 does not
  const hasExtendedFormat = pledgeVersion !== 1;
  const signer = <SignerName name={name} nameUrl={nameUrl} />;

  return (
    <div
      className="relative rounded-lg p-8 md:p-12 bg-[#FDFBF7] dark:bg-card shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)] dark:shadow-[0_20px_60px_-15px_rgba(0,0,0,0.6)]"
      style={{
        border: "8px solid #002B5C",
        outline: "2px solid #002B5C",
        outlineOffset: "-12px",
      }}
    >
      <div className="space-y-8">
        {/* Title */}
        <div className="text-center space-y-2 pb-6 border-b-2 border-[#002B5C] dark:border-border">
          <h2
            className="text-3xl md:text-4xl font-serif tracking-wide text-[#1A1A1A] dark:text-foreground"
            style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
          >
            {pledgeContent.title}
          </h2>
          <p className="text-xs text-[#1A1A1A]/60 dark:text-muted-foreground uppercase tracking-[0.2em] font-sans">
            {pledgeContent.subtitle}
          </p>
          {/* V2: Show header tagline */}
          {hasExtendedFormat && 'header' in pledgeContent && (
            <p className="text-sm text-[#1A1A1A]/80 dark:text-muted-foreground italic mt-2">
              {pledgeContent.header}
            </p>
          )}
        </div>

        {/* Commitment Statement */}
        <div
          className="text-lg leading-relaxed text-[#1A1A1A] dark:text-foreground font-serif"
          style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
        >
          <Trans>I, {signer}, hereby commit to{" "}
          <span className="font-semibold">everyone</span>
          —including strangers, people I disagree with, and even those I
          dislike:</Trans>
        </div>

        {/* Divider */}
        <div className="border-t border-[#1A1A1A]/20 dark:border-border/20" />

        {/* Your Right Section */}
        <div className="space-y-4">
          <h4 className="text-xl md:text-2xl font-bold text-blue-600 dark:text-blue-400 tracking-wide">
            {pledgeContent.yourRight.heading}
          </h4>
          <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A] dark:text-foreground">
            <YourRightTextTailwind version={pledgeVersion} />
          </p>
        </div>

        {/* My Promise Section */}
        <div className="space-y-4">
          <h4 className="text-xl md:text-2xl font-bold text-blue-600 dark:text-blue-400 tracking-wide">
            {pledgeContent.myPromise.heading}
          </h4>
          <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A] dark:text-foreground">
            <MyPromiseTextTailwind version={pledgeVersion} />
          </p>
        </div>

        {/* V2+: The Exception Section */}
        {hasExtendedFormat && 'exception' in pledgeContent && (
          <div className="space-y-4">
            <h4 className="text-xl md:text-2xl font-bold text-blue-600 dark:text-blue-400 tracking-wide">
              {pledgeContent.exception.heading}
            </h4>
            <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A] dark:text-foreground">
              <ExceptionTextTailwind version={pledgeVersion} />
            </p>
          </div>
        )}

        {/* Bottom Section - Signature Layout */}
        <div className="pt-8 border-t-2 border-[#002B5C] dark:border-border">
          {/* Mobile: Stacked centered layout */}
          <div className="flex flex-col items-center gap-6 md:hidden">
            {/* Seal - Logo mark as official stamp */}
            <div className="w-20 h-20 rounded-full border-4 border-[#1A1A1A] dark:border-foreground flex items-center justify-center bg-[#FDFBF7] dark:bg-card shadow-lg">
              <ClarityLogoMark size={72} className="text-[#1A1A1A] dark:text-foreground" />
            </div>

            {/* Name and info - centered */}
            <div className="text-center">
              <h3 className="text-xl font-semibold text-[#1A1A1A] dark:text-foreground">
                {nameUrl ? (
                  <a href={nameUrl} className="hover:text-blue-600 hover:underline transition-colors">
                    {name}
                  </a>
                ) : name}
              </h3>
              {role && (
                <p className="text-sm text-[#1A1A1A]/70 dark:text-muted-foreground mt-1">
                  {role}
                </p>
              )}
            </div>

            {/* Date */}
            <div className="text-center">
              <SignedDate signedAt={signedAt} />
            </div>

            {/* QR Code - Mobile */}
            {showQrCode && profileUrl && (
              <div className="bg-white p-3 rounded-lg shadow-sm">
                <QRCodeSVG
                  value={profileUrl}
                  size={100}
                  level="M"
                />
                <p className="text-xs text-center text-muted-foreground mt-2">
                  <Trans>Scan to view</Trans>
                </p>
              </div>
            )}
          </div>

          {/* Desktop: Horizontal balanced layout */}
          <div className="hidden md:flex items-center gap-8">
            {/* Left: Avatar + Name */}
            <div className="flex-1 flex items-center gap-4">
              {nameUrl ? (
                <a href={nameUrl} className="flex items-center gap-4 group/sig">
                  <GravatarAvatar
                    email={email}
                    name={name}
                    size="md"
                    avatarColor={avatarColor}
                    photoUrl={photoUrl}
                    isPledger={true}
                  />
                  <div>
                    <h3 className="text-lg font-semibold text-[#1A1A1A] dark:text-foreground leading-tight group-hover/sig:text-blue-600 group-hover/sig:underline transition-colors">
                      {name}
                    </h3>
                    {role && (
                      <p className="text-sm text-[#1A1A1A]/70 dark:text-muted-foreground mt-0.5">
                        {role}
                      </p>
                    )}
                  </div>
                </a>
              ) : (
                <>
                  <GravatarAvatar
                    email={email}
                    name={name}
                    size="md"
                    avatarColor={avatarColor}
                    photoUrl={photoUrl}
                    isPledger={true}
                  />
                  <div>
                    <h3 className="text-lg font-semibold text-[#1A1A1A] dark:text-foreground leading-tight">
                      {name}
                    </h3>
                    {role && (
                      <p className="text-sm text-[#1A1A1A]/70 dark:text-muted-foreground mt-0.5">
                        {role}
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Center: Seal - Logo mark as official stamp */}
            <div className="w-20 h-20 rounded-full border-4 border-[#1A1A1A] dark:border-foreground flex items-center justify-center bg-[#FDFBF7] dark:bg-card shadow-lg flex-shrink-0">
              <ClarityLogoMark size={72} className="text-[#1A1A1A] dark:text-foreground" />
            </div>

            {/* Right: QR Code (export mode) or Date */}
            {showQrCode && profileUrl ? (
              <div className="flex-1 flex justify-end">
                <div className="bg-white p-2 rounded">
                  <QRCodeSVG
                    value={profileUrl}
                    size={80}
                    level="M"
                  />
                </div>
              </div>
            ) : (
              <div className="flex-1 text-right">
                <SignedDate signedAt={signedAt} />
              </div>
            )}
          </div>
        </div>

        {/* Export mode: Acceptance count and watermark */}
        {exportMode && (
          <div className="mt-6 pt-4 border-t border-[#1A1A1A]/10 text-center space-y-2">
            {acceptanceCount > 0 && (
              <p className="text-sm text-blue-600 font-medium">
                {acceptanceCount === 1
                  ? t`1 person accepted ${name.split(" ")[0] as string}'s pledge`
                  : t`${acceptanceCount} people accepted ${name.split(" ")[0] as string}'s pledge`}
              </p>
            )}
            <p className="text-xs text-[#1A1A1A]/50 tracking-wide">
              <Trans>claritypledge.com</Trans>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
