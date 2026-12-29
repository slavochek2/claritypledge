/**
 * @file org-join-terms.tsx
 * @description The Clarity Group Terms on /groups/:slug/join, in its three forms: a member's accepted version
 * (read-only), a non-member reading them (read-only, P1549 decision 12) and a learner accepting them.
 */
import { uiLocale } from "@/i18n/format";
import { TranslatedNote } from "@/i18n/translated-note";
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Link } from "react-router-dom";
import { LetterProgressBar } from "@/app/components/letters/letter-progress-bar";
import { SEO } from "@/app/components/seo";
import { Button } from "@/components/ui/button";
import { FocusHeader } from "@/app/components/layout/focus-header";
import { CertificateFrame, CertificateOathBody } from "@/app/components/agreements/certificate-frame";
import { COA_VERSIONS, CURRENT_COA_VERSION, type CoaVersion } from "@/app/content/coa-versions";
import type { Organization } from "@/app/data/organizations-service.interface";

function MemberTermsCaption({ org, myTerms, coaVersion }: { org: Organization; myTerms: { version: number; acceptedAt: string }; coaVersion: CoaVersion }) {
  useLanguage();
  const version = myTerms.version;
  const acceptedOn = new Date(myTerms.acceptedAt).toLocaleDateString(uiLocale('device'), {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  return (
    <p className="text-center text-sm text-muted-foreground">
                  {coaVersion === myTerms.version ? (
                    coaVersion !== CURRENT_COA_VERSION ? (
                      <Trans>You accepted these terms on {acceptedOn}. This is version {version}, the one you agreed to; the group&apos;s current terms are version {CURRENT_COA_VERSION}.</Trans>
                    ) : (
                      <Trans>You accepted these terms on {acceptedOn}. This is version {version}, the one you agreed to.</Trans>
                    )
                  ) : (
                    <>
                      <Trans>You are a member of {org.name}. These are the terms this group
                      runs on; the version you accepted is no longer on record here.</Trans>
                    </>
                  )}
                </p>
  );
}

export function OrgJoinTerms({ org, myTerms, viewTerms, joinViaLearning, showAlreadyLearned, groupName, orgPath, afterPath, accepting, onAccept, goBack, onJoinFromView }: {
  org: Organization;
  myTerms: { version: number; acceptedAt: string } | null;
  viewTerms: boolean;
  joinViaLearning: boolean;
  showAlreadyLearned: boolean;
  groupName: string;
  orgPath: string;
  afterPath: string;
  accepting: boolean;
  onAccept: () => void;
  goBack: () => void;
  onJoinFromView: () => void;
}) {
  useLanguage();
  // A member reads the version they accepted; everyone else reads the current one.
  // The registry keeps every version forever precisely so this is possible
  // (coa-versions.ts) — rendering CURRENT to a member pinned to an older version
  // would show them a document they never agreed to, under their own acceptance.
  // Falls back to CURRENT if a row somehow holds a version the registry lost.
  const coaVersion = (myTerms && (myTerms.version in COA_VERSIONS)
    ? (myTerms.version as CoaVersion)
    : CURRENT_COA_VERSION);
  const coa = COA_VERSIONS[coaVersion];
  const sections = [coa.yourRight, coa.myPromise, coa.exception];

  return (
    <div className="min-h-screen px-4 pt-6 pb-16">
      <SEO
        title={t`Join ${org.name}`}
        description={t`Accept the Clarity Group Terms to join ${org.name}.`}
        url={`/groups/${org.slug}/join`}
      />
      <div className="mx-auto max-w-2xl space-y-6">
        <FocusHeader fallback={afterPath} />
        <div>
          {!myTerms && (
            <div className="mb-3" data-testid="join-terms-step">
              {joinViaLearning
                ? <LetterProgressBar currentChapter={3} totalChapters={4} stepCount={1} committedSteps={0} label={t`Step 4 of 4`} />
                : <p className="text-center text-xs text-muted-foreground"><Trans>Group terms</Trans></p>}
            </div>
          )}
          <h1 className="text-center text-2xl font-bold md:text-3xl">
            {myTerms ? t`${org.name} — terms` : t`Join ${groupName}`}
          </h1>
          {/* The COA intro is the page subtitle, NOT a line inside the certificate.
              Stating "not legally binding" within the document made the document
              argue about its own force; above it, it frames what the reader is
              about to read. Still sourced from the versioned registry so it stays
              pinned to the terms_version a member accepted. */}
          <p className="mt-2 text-center text-muted-foreground" data-testid="terms-subtitle">
            {showAlreadyLearned ? t`The Clarity Group Terms are the Clarity Meeting Principle, promised to every member. Not legally binding.` : coa.intro}
          </p>
          {myTerms && (
            <p className="mt-2 text-center text-sm">
              <Link
                to={`/prepare?review=${encodeURIComponent(`${orgPath}/join`)}`}
                state={{ fromCaller: true }}
                className="inline-flex min-h-11 items-center font-medium text-blue-600 underline underline-offset-2 dark:text-blue-400"
                data-testid="review-how-we-talk"
              >
                <Trans>Review how we talk</Trans>
              </Link>
            </p>
          )}
        </div>

        {/* Same certificate shell as the bilateral Clarity Partner Agreement
            (certificate-frame.tsx) — one visual language for every commitment. */}
        <CertificateFrame
          ariaLabel={t`Clarity Group Terms`}
          title={coa.title}
          kicker={t`A commitment to every member`}
          epigraph={t`We all crave being understood. Let's commit to listen.`}
        >
          <CertificateOathBody sections={sections} />

          {/* Accept lives INSIDE the frame, in the certificate's navy — the same
              construction as the pledge, where the submit button sits within the
              bordered field (sign-pledge-form.tsx). A blue button floating below
              the frame read as unrelated page chrome; here the act of accepting
              is visibly part of the document being accepted. */}
          <div className="space-y-2 pt-2">
            {myTerms ? (
              /* Read-only for members. No accept action: they already accepted, and a
                 second Accept would be an idempotent no-op wearing a primary button.
                 The certificate above renders THEIR version (see coaVersion), so the
                 caption can name the date and version honestly. The one case it
                 cannot is a row holding a version the registry no longer has: there
                 the document shown is not theirs, so the copy drops back to the
                 neutral form rather than dating a claim about a document nobody
                 can produce. */
              <>
                <MemberTermsCaption org={org} myTerms={myTerms} coaVersion={coaVersion} />
                {/* min-h-11 to match the primary Accept button on the non-member
                    branch: viewport QA measured Back at 44px and Accept at 40px, so
                    the secondary control was the taller of the two. */}
                <Button
                  variant="outline"
                  className="min-h-11 w-full"
                  onClick={goBack}
                >
                  <Trans>Back to {org.name}</Trans>
                </Button>
              </>
            ) : viewTerms ? (
              <Button
                size="lg"
                className="min-h-11 w-full py-4 text-base font-semibold md:py-6 md:text-lg"
                onClick={onJoinFromView}
              >
                <Trans>Join {groupName}</Trans>
              </Button>
            ) : (
            <>
            <Button
              onClick={onAccept}
              disabled={accepting}
              size="lg"
              className="min-h-11 w-full py-4 text-base font-semibold md:py-6 md:text-lg"
            >
              {accepting ? t`Joining…` : t`Accept and join`}
            </Button>
            <TranslatedNote />
            </>
            )}
          </div>
        </CertificateFrame>
      </div>
    </div>
  );
}
