/**
 * @file invite-offer.ts
 * @description P1837: a one-shot hand-off from New group to the new chat's header: after Create, the invite sheet
 * (link + QR) opens once for that conversation. Module-level because the dialog closes as the chat opens.
 */
const offered = new Set<string>();

export function offerInvite(conversationId: string): void {
  offered.add(conversationId);
}

/** True once for an offered conversation, then false: the sheet opens a single time. */
export function takeInviteOffer(conversationId: string): boolean {
  return offered.delete(conversationId);
}
