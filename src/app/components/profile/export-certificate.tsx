import { uiLocale } from "@/i18n/format";
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { forwardRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { PLEDGE_TEXT, YourRightText, MyPromiseText, ExceptionText } from "@/app/content/pledge-text";
import { profilePath } from "@/lib/profile-path";

interface ExportCertificateProps {
  name: string;
  role?: string;
  signedAt: string;
  slug: string;
  acceptanceCount: number;
  avatarColor?: string;
  /** @deprecated No longer used - all users are verified. Kept for API compatibility. */
  isVerified?: boolean;
}

/**
 * Fixed-size certificate component for PNG export.
 * Renders at 1080x1080 pixels with inline styles for html-to-image compatibility.
 */
export const ExportCertificate = forwardRef<HTMLDivElement, ExportCertificateProps>(
  ({ name, role, signedAt, slug, acceptanceCount, avatarColor }, ref) => {
    useLanguage();
    // Use production domain for QR code (export is for sharing externally)
    const profileUrl = `https://claritypledge.com${profilePath(slug)}`;

    // Truncate long names/roles
    const displayName = name.length > 30 ? name.slice(0, 27) + "..." : name;
    const displayRole = role && role.length > 40 ? role.slice(0, 37) + "..." : role;

    return (
      <div
        ref={ref}
        style={{
          width: "1080px",
          height: "1080px",
          padding: "60px",
          backgroundColor: "#FDFBF7",
          border: "16px solid #002B5C",
          outline: "4px solid #002B5C",
          outlineOffset: "-24px",
          boxSizing: "border-box",
          fontFamily: "system-ui, -apple-system, sans-serif",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Title */}
        <div
          style={{
            textAlign: "center",
            paddingBottom: "20px",
            borderBottom: "3px solid #002B5C",
            marginBottom: "30px",
          }}
        >
          <h2
            style={{
              fontSize: "48px",
              fontWeight: "400",
              letterSpacing: "0.05em",
              color: "#1A1A1A",
              margin: "0 0 10px 0",
              fontFamily: "Georgia, serif",
            }}
          >
            {PLEDGE_TEXT.title}
          </h2>
          <p
            style={{
              fontSize: "14px",
              color: "rgba(26, 26, 26, 0.6)",
              textTransform: "uppercase",
              letterSpacing: "0.2em",
              margin: 0,
            }}
          >
            {PLEDGE_TEXT.subtitle}
          </p>
        </div>

        {/* Commitment Statement */}
        <div
          style={{
            fontSize: "24px",
            lineHeight: "1.6",
            color: "#1A1A1A",
            fontFamily: "Georgia, serif",
            marginBottom: "20px",
          }}
        >
          <Trans>I, <span style={{ fontWeight: "bold" }}>{displayName}</span>, hereby commit to{" "}
          <span style={{ fontWeight: "600" }}>everyone</span>
          —including strangers, people I disagree with, and even those I dislike:</Trans>
        </div>

        {/* Divider */}
        <div
          style={{
            borderTop: "1px solid rgba(26, 26, 26, 0.2)",
            marginBottom: "20px",
          }}
        />

        {/* Your Right Section */}
        <div style={{ marginBottom: "20px" }}>
          <h4
            style={{
              fontSize: "28px",
              fontWeight: "bold",
              color: "#2563eb",
              letterSpacing: "0.05em",
              margin: "0 0 15px 0",
            }}
          >
            {PLEDGE_TEXT.yourRight.heading}
          </h4>
          <p
            style={{
              fontSize: "20px",
              lineHeight: "1.6",
              color: "#1A1A1A",
              margin: 0,
            }}
          >
            <YourRightText />
          </p>
        </div>

        {/* My Promise Section */}
        <div style={{ marginBottom: "20px" }}>
          <h4
            style={{
              fontSize: "28px",
              fontWeight: "bold",
              color: "#2563eb",
              letterSpacing: "0.05em",
              margin: "0 0 15px 0",
            }}
          >
            {PLEDGE_TEXT.myPromise.heading}
          </h4>
          <p
            style={{
              fontSize: "20px",
              lineHeight: "1.6",
              color: "#1A1A1A",
              margin: 0,
            }}
          >
            <MyPromiseText />
          </p>
        </div>

        {/* The Exception Section */}
        <div style={{ marginBottom: "25px" }}>
          <h4
            style={{
              fontSize: "28px",
              fontWeight: "bold",
              color: "#2563eb",
              letterSpacing: "0.05em",
              margin: "0 0 15px 0",
            }}
          >
            {PLEDGE_TEXT.exception.heading}
          </h4>
          <p
            style={{
              fontSize: "20px",
              lineHeight: "1.6",
              color: "#1A1A1A",
              margin: 0,
            }}
          >
            <ExceptionText />
          </p>
        </div>

        {/* Spacer to push bottom content down */}
        <div style={{ flex: 1 }} />

        {/* Bottom Section */}
        <div
          style={{
            paddingTop: "20px",
            borderTop: "3px solid #002B5C",
          }}
        >
          {/* Signature row: Avatar+Name | Seal | QR Code */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: "16px",
            }}
          >
            {/* Left: Avatar + Name + Date */}
            <div style={{ display: "flex", alignItems: "center", gap: "16px", flex: 1 }}>
              {/* Avatar circle - uses user's avatar color if available */}
              <div
                style={{
                  width: "64px",
                  height: "64px",
                  borderRadius: "50%",
                  backgroundColor: avatarColor || "#1A1A1A",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "white",
                  fontSize: "28px",
                  fontWeight: "600",
                  flexShrink: 0,
                }}
              >
                {name.charAt(0).toUpperCase()}
              </div>
              <div>
                <h3
                  style={{
                    fontSize: "22px",
                    fontWeight: "600",
                    color: "#1A1A1A",
                    margin: "0 0 4px 0",
                  }}
                >
                  {displayName}
                </h3>
                {displayRole && (
                  <p
                    style={{
                      fontSize: "16px",
                      color: "rgba(26, 26, 26, 0.7)",
                      margin: "0 0 4px 0",
                    }}
                  >
                    {displayRole}
                  </p>
                )}
                {/* Date signed - removed "Verified" badge as all users are verified */}
                <span
                  style={{
                    fontSize: "14px",
                    color: "rgba(26, 26, 26, 0.5)",
                  }}
                >
                  {((date: string) => t`Signed ${date}`)(new Date(signedAt).toLocaleDateString(uiLocale(), {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  }))}
                </span>
              </div>
            </div>

            {/* Center: Seal - Logo mark as official stamp */}
            <div
              style={{
                width: "120px",
                display: "flex",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  width: "80px",
                  height: "80px",
                  borderRadius: "50%",
                  border: "4px solid #1A1A1A",
                  backgroundColor: "#FDFBF7",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  boxShadow: "0 4px 12px rgba(26, 26, 26, 0.2)",
                }}
              >
                {/* Logo mark as seal - blue "C" logo */}
                <svg
                  width="48"
                  height="48"
                  viewBox="0 0 128 128"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <circle cx="64" cy="64" r="64" fill="#2563eb" />
                  <path
                    d="M88 40.5 C 82 35 73 32 64 32 C 44 32 32 48 32 64 C 32 80 44 96 64 96 C 73 96 82 93 88 87.5"
                    stroke="white"
                    strokeWidth="14"
                    strokeLinecap="round"
                    fill="none"
                  />
                </svg>
              </div>
            </div>

            {/* Right: QR Code (larger) */}
            <div style={{ flex: 1, display: "flex", justifyContent: "flex-end" }}>
              <div
                style={{
                  backgroundColor: "white",
                  padding: "10px",
                  borderRadius: "8px",
                  boxShadow: "0 2px 8px rgba(0, 0, 0, 0.1)",
                }}
              >
                <QRCodeSVG value={profileUrl} size={180} level="M" />
              </div>
            </div>
          </div>

          {/* Acceptance count and watermark */}
          <div
            style={{
              textAlign: "center",
              paddingTop: "12px",
              borderTop: "1px solid rgba(26, 26, 26, 0.1)",
            }}
          >
            {acceptanceCount > 0 && (
              <p
                style={{
                  fontSize: "18px",
                  color: "#2563eb",
                  fontWeight: "500",
                  margin: "0 0 10px 0",
                }}
              >
                {acceptanceCount === 1
                  ? t`1 person accepted ${name.split(" ")[0] as string}'s pledge`
                  : t`${acceptanceCount} people accepted ${name.split(" ")[0] as string}'s pledge`}
              </p>
            )}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
              }}
            >
              {/* Inline logo mark for html-to-image compatibility - blue "C" logo */}
              <svg
                width="20"
                height="20"
                viewBox="0 0 128 128"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <circle cx="64" cy="64" r="64" fill="#2563eb" />
                <path
                  d="M88 40.5 C 82 35 73 32 64 32 C 44 32 32 48 32 64 C 32 80 44 96 64 96 C 73 96 82 93 88 87.5"
                  stroke="white"
                  strokeWidth="14"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
              <p
                style={{
                  fontSize: "14px",
                  color: "rgba(26, 26, 26, 0.5)",
                  letterSpacing: "0.1em",
                  margin: 0,
                }}
              >
                <Trans>claritypledge.com</Trans>
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }
);

ExportCertificate.displayName = "ExportCertificate";
