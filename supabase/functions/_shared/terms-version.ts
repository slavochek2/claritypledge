/**
 * P1487: the ONE terms version the server accepts with a request. Mirrors CURRENT_TERMS_VERSION
 * in src/lib/constants.ts (the only version the client sends); a superseded version is refused,
 * so an acceptance can never be recorded against old terms. Bump both together — the parity test
 * src/tests/p1487-terms-version-single-source.test.ts fails when they, or the
 * consume_pending_terms_acceptance migration, disagree.
 */
export const SERVER_CURRENT_TERMS_VERSION = 'v2.3';

export function isCurrentTermsVersion(v: unknown): v is typeof SERVER_CURRENT_TERMS_VERSION {
  return v === SERVER_CURRENT_TERMS_VERSION;
}

/**
 * P1592: the versions whose acceptance INCLUDES the mirror consent, which is what the mirror
 * functions (mirror-reply, mirror-portrait) gate on. v1.6, v1.7, v1.8, v1.9, v2.0, v2.1, v2.2 and v2.3 are notice versions: v1.6 changed where
 * transcription text goes, v1.7 added canvas drafting, v1.8 next versions from event rounds, v1.9 publishing a point into a chat, v2.0 the public attendee list, v2.1 notification emails a person can turn off, v2.2 story drafts in Clarify and v2.3 ClarityPledge Support, and none asked for anything new about the mirror consent, so a person who accepted
 * v1.5 already gave the mirror consent v1.5 asked for. A later BLOCKING version must reset this
 * list to its own version alone. Deliberately separate from SERVER_CURRENT_TERMS_VERSION: the
 * invitation functions keep the single-version rule (P1487), and the parity tests keep meaning
 * "the one version the client sends".
 */
export const MIRROR_CONSENT_VERSIONS: readonly string[] = ['v1.5', 'v1.6', 'v1.7', 'v1.8', 'v1.9', 'v2.0', 'v2.1', 'v2.2', SERVER_CURRENT_TERMS_VERSION];

export function hasMirrorConsentVersion(v: unknown): boolean {
  return typeof v === 'string' && MIRROR_CONSENT_VERSIONS.includes(v);
}

/**
 * P1555: the versions with which ClarityPledge Support may call the AI. Its own list, not the mirror's: a later
 * blocking version for the mirror must not decide this. The version that tells members the team reads support
 * chats (v2.3) is a notice: a person is recorded only when they dismiss it, so every version the mirror accepts today counts.
 */
export const SUPPORT_TERMS_VERSIONS: readonly string[] = ['v1.5', 'v1.6', 'v1.7', 'v1.8', 'v1.9', 'v2.0', 'v2.1', 'v2.2', SERVER_CURRENT_TERMS_VERSION];
