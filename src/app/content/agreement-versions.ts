/**
 * Versioned registry for the Clarity Partner Agreement oath body (P857).
 *
 * Mirrors PLEDGE_VERSIONS (pledge-text.tsx) for the agreement surface. The
 * agreement is bilateral: the mutuality lives in the certificate's two-name
 * intro ("We, {A} and {B}, agree to:") and two signature slots, while the oath
 * body stays the identical first-person VERIFIED_UNDERSTANDING_OATH so the
 * directional min ("the lower of our two numbers") is unambiguous per signer
 * and the constant stays literally shared with the pledge.
 *
 * - "legacy": the bilateral oath that existed before versioning was introduced.
 *   String key (not 1/2/3) — the agreement never had a prior versioning regime,
 *   so a numeric key would falsely imply a sequence. Permanent grandfathering
 *   label with no implied successor. Apostrophes are typographic U+2019 (’) and
 *   the dash is em-dash U+2014 (—) — the certificate previously stored these as
 *   HTML entities; here they are literal glyphs (unit/component tests assert them
 *   verbatim).
 * - 4: number-first commitment. Oath body points at VERIFIED_UNDERSTANDING_OATH[4]
 *   so editing the shared constant once updates both the pledge and the agreement.
 * - 5: P928 — "intention" → "intended meaning". Points at VERIFIED_UNDERSTANDING_OATH[5].
 *   Adding '5' to the live set requires the agreement_version CHECK to allow '5'
 *   (migration 20260611..._p928_agreement_version_v5.sql) and toAgreementVersion to map it.
 *
 * title / subtitle / commitmentIntro are stored for completeness but are NOT
 * wired to certificate rendering by P857 — the certificate's bilateral intro line
 * stays hardcoded in JSX (Resolved Decision 1). Only the three oath blocks
 * (yourRight / myPromise / exception) are read from this registry.
 */

import { copyOf } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { VERIFIED_UNDERSTANDING_OATH } from "./verified-understanding-oath";

export const AGREEMENT_VERSIONS = copyOf(() => ({
  legacy: {
    title: t`Clarity Partner Agreement`,
    subtitle: t`A mutual commitment to clarity`,
    commitmentIntro: (creatorName: string, partnerName: string) =>
      t`We, ${creatorName} and ${partnerName}, agree to:`,
    yourRight: {
      heading: t`YOUR RIGHT`,
      text: t`When we speak, if either of us needs to know the other truly understood them, we can ask to have it mirrored back.`,
      boldPhrases: [],
    },
    myPromise: {
      heading: t`OUR PROMISE`,
      text: t`We will explain back what we think the other meant—withholding judgment or criticism—so they can confirm or correct us. We won’t pretend to understand if we don’t.`,
      boldPhrases: [],
    },
    exception: {
      heading: t`THE EXCEPTION`,
      text: t`If either of us can’t keep this promise in the moment, we’ll explain why.`,
      boldPhrases: [],
    },
  },
  4: {
    title: t`Clarity Partner Agreement`,
    subtitle: t`A mutual commitment to clarity`,
    commitmentIntro: (creatorName: string, partnerName: string) =>
      t`We, ${creatorName} and ${partnerName}, agree to:`,
    // Oath body is the shared, versioned constant (also used by the pledge).
    // Editing VERIFIED_UNDERSTANDING_OATH[4] updates both surfaces at once.
    yourRight: VERIFIED_UNDERSTANDING_OATH[4].yourRight,
    myPromise: VERIFIED_UNDERSTANDING_OATH[4].myPromise,
    exception: VERIFIED_UNDERSTANDING_OATH[4].exception,
  },
  5: {
    title: t`Clarity Partner Agreement`,
    subtitle: t`A mutual commitment to clarity`,
    commitmentIntro: (creatorName: string, partnerName: string) =>
      t`We, ${creatorName} and ${partnerName}, agree to:`,
    // P928: "intention" → "intended meaning". Shared constant — pledge + agreement converge.
    yourRight: VERIFIED_UNDERSTANDING_OATH[5].yourRight,
    myPromise: VERIFIED_UNDERSTANDING_OATH[5].myPromise,
    exception: VERIFIED_UNDERSTANDING_OATH[5].exception,
  },
} as const));

export type AgreementVersion = keyof typeof AGREEMENT_VERSIONS;

// The single intended lever (sole rollback point — flip back to 4 to revert wording,
// or 'legacy' to revert to the pre-versioning oath). P928: flipped to v5 ("intended
// meaning"). Existing rows stay pinned to their stored version (grandfathered via
// clarity_agreements.agreement_version), so they never re-render.
export const CURRENT_AGREEMENT_VERSION: AgreementVersion = 5;
