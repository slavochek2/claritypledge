import { useLanguage } from "@/i18n/use-language";
import { copyOf } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { ReactNode } from "react";
import { VERIFIED_UNDERSTANDING_OATH } from "./verified-understanding-oath";
import { OathText } from "./oath-emphasis";

/**
 * Centralized pledge text content with versioning support.
 * Single source of truth for all pledge wording across the application.
 *
 * Version 1: "The Clarity Pledge" - Original pledge text
 * Version 2: "The Clarity Pledge" - Updated pledge text
 * Version 3: "The Clarity Pledge" - "without" → "withholding" judgment
 *            More honest language acknowledging humans HAVE judgments but commit
 *            to withholding them during the reflect-back moment.
 * Version 4: number-first commitment (verified understanding). The oath body is
 *            the shared VERIFIED_UNDERSTANDING_OATH constant (also used by the
 *            Clarity Partner Agreement); the pledge keeps its unilateral framing.
 *
 * Used by:
 * - ProfileCertificate (profile page display)
 * - SignPledgeForm (sign up flow)
 * - ExportCertificate (image export)
 */

// ============================================================================
// VERSIONED PLEDGE CONTENT
// ============================================================================

/** Versions 2 and 3: everything but the wording of the promise. */
function mirrorBackVersion(myPromiseText: string) {
  return {
    title: t`The Clarity Pledge`,
    subtitle: t`A Public Promise`,
    header: t`We all crave being understood. Let's commit to listen.`,
    commitmentIntro: (name: string) =>
      t`I, ${name}, hereby commit to everyone—including strangers, people I disagree with, and even those I dislike:`,
    yourRight: {
      heading: t`YOUR RIGHT`,
      text: t`When we speak, if you need to know I truly understand you, please ask me to mirror back what I heard.`,
    },
    myPromise: {
      heading: t`MY PROMISE`,
      text: myPromiseText,
    },
    exception: {
      heading: t`THE EXCEPTION`,
      text: t`If I can't keep this promise in the moment, I'll explain why.`,
    },
  } as const;
}

// eslint-disable-next-line react-refresh/only-export-components
export const PLEDGE_VERSIONS = copyOf(() => ({
  1: {
    title: t`The Clarity Pledge`,
    subtitle: t`A Public Promise`,
    commitmentIntro: (name: string) =>
      t`I, ${name}, hereby commit to everyone—including strangers, people I disagree with, and even those I dislike:`,
    yourRight: {
      heading: t`YOUR RIGHT`,
      text: t`When we talk, if you need to check whether I understood your idea in the way you meant it, please ask me to explain back to you how I understood it.`,
    },
    myPromise: {
      heading: t`MY PROMISE`,
      text: t`I promise to try to explain back what I think you meant without judgment or criticism so you can confirm or correct my understanding. Crucially, I promise not to pretend I understand your idea if I don't. If I cannot follow this promise, I will explain why.`,
    },
  },
  2: mirrorBackVersion(t`I will explain back what I think you meant—without judgment or criticism—so you can confirm or correct me. I won't pretend to understand if I don't.`),
  3: mirrorBackVersion(t`I will explain back what I think you meant—withholding judgment or criticism—so you can confirm or correct me. I won't pretend to understand if I don't.`),
  4: {
    title: t`The Clarity Pledge`,
    subtitle: t`A Public Promise`,
    header: t`We all crave being understood. Let's commit to listen.`,
    commitmentIntro: (name: string) =>
      t`I, ${name}, hereby commit to everyone—including strangers, people I disagree with, and even those I dislike:`,
    // Oath body is the shared, versioned constant (also used by the agreement).
    yourRight: VERIFIED_UNDERSTANDING_OATH[4].yourRight,
    myPromise: VERIFIED_UNDERSTANDING_OATH[4].myPromise,
    exception: VERIFIED_UNDERSTANDING_OATH[4].exception,
  },
  5: {
    title: t`The Clarity Pledge`,
    subtitle: t`A Public Promise`,
    header: t`We all crave being understood. Let's commit to listen.`,
    commitmentIntro: (name: string) =>
      t`I, ${name}, hereby commit to everyone—including strangers, people I disagree with, and even those I dislike:`,
    // P928: "intention" → "intended meaning". Oath body is the shared, versioned
    // constant (also used by the agreement) — edit it once, both surfaces converge.
    yourRight: VERIFIED_UNDERSTANDING_OATH[5].yourRight,
    myPromise: VERIFIED_UNDERSTANDING_OATH[5].myPromise,
    exception: VERIFIED_UNDERSTANDING_OATH[5].exception,
  },
} as const));

export type PledgeVersion = keyof typeof PLEDGE_VERSIONS;

// Default to current version. This is the single intended lever — every
// default-rendering surface and write path resolves through this constant.
// P1587: the value lives in pledge-version.ts so callers that only need the number do not load the pledge text.
import { CURRENT_PLEDGE_VERSION } from "./pledge-version";
// eslint-disable-next-line react-refresh/only-export-components
export { CURRENT_PLEDGE_VERSION };

// ============================================================================
// PLAIN TEXT VERSIONS (backwards compatible - tracks the current version)
// ============================================================================

// eslint-disable-next-line react-refresh/only-export-components
export const PLEDGE_TEXT = copyOf(() => ({
  title: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].title,
  subtitle: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].subtitle,
  header: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].header,
  commitmentIntro: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].commitmentIntro,
  yourRight: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].yourRight,
  myPromise: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].myPromise,
  exception: PLEDGE_VERSIONS[CURRENT_PLEDGE_VERSION].exception,
} as const));

// ============================================================================
// JSX VERSIONS (with bold formatting for React components)
// Supports versioning via optional `version` parameter (defaults to current)
// ============================================================================

/** One part of the shared oath. It follows the language itself, so the renderers below need no hook. */
function SharedOath({ version, part, variant }: { version: 4 | 5; part: "yourRight" | "myPromise" | "exception"; variant: "tailwind" | "inline" }): ReactNode {
  useLanguage();
  const { text, boldPhrases } = VERIFIED_UNDERSTANDING_OATH[version][part];
  return <OathText text={text} boldPhrases={boldPhrases} variant={variant} />;
}

/**
 * "Your Right" section with bold formatting.
 * Used in certificates and pledge displays.
 */
export function YourRightText({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 1) {
    return (
      <>
        <Trans>When we talk, if you need to check whether I understood your idea in the
        way you meant it, please ask me to{" "}
        <span style={{ fontWeight: "bold" }}>explain back</span> to you how I
        understood it.</Trans>
      </>
    );
  }
  if (version === 4 || version === 5) {
    // P857: emphasis single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="yourRight" variant="inline" />
    );
  }
  // Version 2 and 3 (same YOUR RIGHT text)
  return (
    <>
      <Trans>When we speak, if you need to know I truly understand you, please ask me
      to <span style={{ fontWeight: "bold" }}>mirror back</span> what I heard.</Trans>
    </>
  );
}

/**
 * "Your Right" section with Tailwind bold classes.
 * Used in components with Tailwind styling.
 */
export function YourRightTextTailwind({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 1) {
    return (
      <>
        <Trans>When we talk, if you need to check whether I understood your idea in the
        way you meant it, please ask me to{" "}
        <span className="font-bold">explain back</span> to you how I understood
        it.</Trans>
      </>
    );
  }
  if (version === 4 || version === 5) {
    // P857: emphasis single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="yourRight" variant="tailwind" />
    );
  }
  // Version 2 and 3 (same YOUR RIGHT text)
  return (
    <>
      <Trans>When we speak, if you need to know I truly understand you, please ask me
      to <span className="font-bold">mirror back</span> what I heard.</Trans>
    </>
  );
}

/**
 * "My Promise" section with bold formatting (inline styles).
 * Used in ExportCertificate where inline styles are required.
 */
export function MyPromiseText({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 1) {
    return (
      <>
        <Trans>I promise to <span style={{ fontWeight: "bold" }}>try</span> to{" "}
        <span style={{ fontWeight: "bold" }}>explain back</span> what I think you
        meant
        <span style={{ fontWeight: "bold" }}> without judgment or criticism</span>{" "}
        so you can confirm or correct my understanding. Crucially, I{" "}
        <span style={{ fontWeight: "bold" }}>promise not to pretend I understand</span>{" "}
        your idea if I don't. If I cannot follow this promise, I will explain why.</Trans>
      </>
    );
  }
  if (version === 2) {
    return (
      <>
        <Trans>I will <span style={{ fontWeight: "bold" }}>explain back</span> what I
        think you meant—
        <span style={{ fontWeight: "bold" }}>without judgment or criticism</span>
        —so you can confirm or correct me. I{" "}
        <span style={{ fontWeight: "bold" }}>won't pretend to understand</span> if
        I don't.</Trans>
      </>
    );
  }
  if (version === 4 || version === 5) {
    // P857: emphasis single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="myPromise" variant="inline" />
    );
  }
  // Version 3
  return (
    <>
      <Trans>I will <span style={{ fontWeight: "bold" }}>explain back</span> what I
      think you meant—
      <span style={{ fontWeight: "bold" }}>withholding judgment or criticism</span>
      —so you can confirm or correct me. I{" "}
      <span style={{ fontWeight: "bold" }}>won't pretend to understand</span> if
      I don't.</Trans>
    </>
  );
}

/**
 * "My Promise" section with Tailwind bold classes.
 * Used in components with Tailwind styling.
 */
export function MyPromiseTextTailwind({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 1) {
    return (
      <>
        <Trans>I promise to <span className="font-bold">try</span> to{" "}
        <span className="font-bold">explain back</span> what I think you meant
        <span className="font-bold"> without judgment or criticism</span> so you
        can confirm or correct my understanding. Crucially, I{" "}
        <span className="font-bold">promise not to pretend I understand</span>{" "}
        your idea if I don't. If I cannot follow this promise, I will explain why.</Trans>
      </>
    );
  }
  if (version === 2) {
    return (
      <>
        <Trans>I will <span className="font-bold">explain back</span> what I think you
        meant—<span className="font-bold">without judgment or criticism</span>—so
        you can confirm or correct me. I{" "}
        <span className="font-bold">won't pretend to understand</span> if I don't.</Trans>
      </>
    );
  }
  if (version === 4 || version === 5) {
    // P857: emphasis single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="myPromise" variant="tailwind" />
    );
  }
  // Version 3
  return (
    <>
      <Trans>I will <span className="font-bold">explain back</span> what I think you
      meant—<span className="font-bold">withholding judgment or criticism</span>—so
      you can confirm or correct me. I{" "}
      <span className="font-bold">won't pretend to understand</span> if I don't.</Trans>
    </>
  );
}

/**
 * "The Exception" section - exists in version 2, 3, and 4 (version-aware).
 */
export function ExceptionText({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 4 || version === 5) {
    // P857: text single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="exception" variant="inline" />
    );
  }
  return (
    <>
      <Trans>If I can't keep this promise in the moment, I'll explain why.</Trans>
    </>
  );
}

/**
 * "The Exception" section with Tailwind - exists in version 2, 3, and 4.
 */
export function ExceptionTextTailwind({ version = CURRENT_PLEDGE_VERSION }: { version?: PledgeVersion }): ReactNode {
  if (version === 4 || version === 5) {
    // P857: text single-sourced via the shared constant + <OathText>.
    return (
      <SharedOath version={version} part="exception" variant="tailwind" />
    );
  }
  return (
    <>
      <Trans>If I can't keep this promise in the moment, I'll explain why.</Trans>
    </>
  );
}

/**
 * Commitment statement intro with bold formatting (inline styles).
 */
export function CommitmentIntroText({ name }: { name: string }): ReactNode {
  return (
    <>
      <Trans>I, <span style={{ fontWeight: "bold" }}>{name}</span>, hereby commit to{" "}
      <span style={{ fontWeight: "600" }}>everyone</span>
      —including strangers, people I disagree with, and even those I dislike:</Trans>
    </>
  );
}

/**
 * Commitment statement intro with Tailwind classes.
 */
export function CommitmentIntroTextTailwind({
  name,
}: {
  name: string;
}): ReactNode {
  return (
    <>
      <Trans>I, <span className="font-bold">{name}</span>, hereby commit to{" "}
      <span className="font-semibold">everyone</span>
      —including strangers, people I disagree with, and even those I dislike:</Trans>
    </>
  );
}
