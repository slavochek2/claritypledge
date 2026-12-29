/**
 * @file host-people-copy.ts
 * @description P1865: every string of the host's call controls in the People list, copied from the spec (§1 to §4).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const HOST_COPY = copyOf(() => ({
  muteButton: (name: string) => t`Mute ${name}`,
  moreFor: (name: string) => t`More for ${name}`,
  removeItem: t`Remove from the call`,
  muteAll: t`Mute all`,
  cancel: t`Cancel`,
  mute: t`Mute`,
  remove: t`Remove`,
  removedHeading: t`Removed from this call`,
  letBackIn: t`Let back in`,
  muteOneAsk: (name: string) => t`Mute ${name} for everyone in the call? Only ${name} can unmute themselves.`,
  muteAllAsk: t`Mute everyone except you? They can unmute themselves.`,
  removeAsk: (name: string) => t`Remove ${name} from this call? They can't come back unless you let them back in.`,
  removeAskEvent: t`Their event registration stays.`,
  removeGuestAsk: (name: string) => t`Remove ${name} from this meeting? They can ask to join again.`,
  muted: (name: string) => t`You muted ${name}`,
  mutedAll: t`You muted everyone`,
  removed: (name: string) => t`You removed ${name}`,
  muteFailed: (name: string) => t`Couldn't mute ${name}. Please try again.`,
  removeFailed: (name: string) => t`Couldn't remove ${name}. Please try again.`,
  muteAllFailed: t`Couldn't mute everyone. Please try again.`,
  /** [FOUNDER DECISION] not in the spec: the failure line of "Let back in", in the pattern of the two above. */
  letInFailed: (name: string) => t`Couldn't let ${name} back in. Please try again.`,
} as const));
