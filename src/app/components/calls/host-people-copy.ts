/**
 * @file host-people-copy.ts
 * @description P1865: every string of the host's call controls in the People list, copied from the spec (§1 to §4).
 */
export const HOST_COPY = {
  muteButton: (name: string) => `Mute ${name}`,
  moreFor: (name: string) => `More for ${name}`,
  removeItem: 'Remove from the call',
  muteAll: 'Mute all',
  cancel: 'Cancel',
  mute: 'Mute',
  remove: 'Remove',
  removedHeading: 'Removed from this call',
  letBackIn: 'Let back in',
  muteOneAsk: (name: string) => `Mute ${name} for everyone in the call? Only ${name} can unmute themselves.`,
  muteAllAsk: 'Mute everyone except you? They can unmute themselves.',
  removeAsk: (name: string) => `Remove ${name} from this call? They can't come back unless you let them back in.`,
  removeAskEvent: 'Their event registration stays.',
  removeGuestAsk: (name: string) => `Remove ${name} from this meeting? They can ask to join again.`,
  muted: (name: string) => `You muted ${name}`,
  mutedAll: 'You muted everyone',
  removed: (name: string) => `You removed ${name}`,
  muteFailed: (name: string) => `Couldn't mute ${name}. Please try again.`,
  removeFailed: (name: string) => `Couldn't remove ${name}. Please try again.`,
  muteAllFailed: "Couldn't mute everyone. Please try again.",
  /** [FOUNDER DECISION] not in the spec: the failure line of "Let back in", in the pattern of the two above. */
  letInFailed: (name: string) => `Couldn't let ${name} back in. Please try again.`,
} as const;
