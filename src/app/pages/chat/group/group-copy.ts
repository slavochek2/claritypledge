/**
 * @file group-copy.ts
 * @description P1800: the words of the group UI. All placeholders ([FOUNDER DECISION: copy] in the spec's UI Contract).
 */
import { copyOf } from '@/i18n/copy';
import { plural, t } from '@lingui/core/macro';
export const GROUP_COPY = copyOf(() => ({
  newGroup: t`New group`,
  namePlaceholder: t`Group name (optional)`,
  next: t`Next`,
  addPeople: t`Add people`,
  create: t`Create`,
  inGroup: t`In group`,
  rename: t`Rename`,
  members: t`Members`,
  remove: t`Remove`,
  leaveGroup: t`Leave group`,
  inviteLink: t`Invite link`,
  save: t`Save`,
  search: t`Search people`,
  noOne: t`Search for someone by @handle, or share My code`,
  createFailed: t`Couldn't create the group. Please try again.`,
  addFailed: t`Couldn't add people. Please try again.`,
  limit: t`You've reached today's limit of new chats. Try again tomorrow.`,
  nothingCreated: t`Nobody could be added, so the group wasn't created. Choose someone else or try again.`,
  renameFailed: t`Couldn't rename the group. Please try again.`,
  removeFailed: t`Couldn't remove them. Please try again.`,
  removeTitle: (name: string) => t`Remove ${name}?`, // [FOUNDER DECISION: copy]
  removeBody: t`They will no longer see this group or its messages.`, // [FOUNDER DECISION: copy]
  eventFallback: t`Group updated`,
  leaveTitle: (name: string | null) => (name ? t`Leave "${name}"?` : t`Leave this group?`), // [FOUNDER DECISION: copy]
  limitPartial: (n: number) => t`Added ${plural(n, { one: '# person', other: '# people' })}. Today's limit of new chats held the rest back. Send them the invite link.`, // [FOUNDER DECISION: copy]
  alreadyIn: t`Everyone you picked is already in the group.`, // [FOUNDER DECISION: copy]
  membersCount: (n: number) => t`Members · ${n}`, // P1857 D125 (founder): without "of 100000"
  // P1964 [FOUNDER DECISION: copy]. The comment is for the translator: "Left" is also a side.
  left: t({ message: 'Left', comment: 'Heading over the people who were in this group and are not in it now' }),
  creator: t`Admin`, // P1952 (founder, 2026-12-29): "Creator" reads as something else
  memberLine: (n: number) => plural(n, { one: '# member', other: '# members' }), // P1952 [FOUNDER DECISION: copy]
} as const));

export const NAME_MAX = 60;
/** P1892: groups have no size limit; the server takes at most this many people in one Create or Add (_circle_people_check). */
export const PICK_MAX = 20;

/** One line for everyone refused, shown to the adder only. */
export const cantBeAddedLine = (names: string[]): string => t`${names.join(', ')} can't be added`;
export const removeLabel = (name: string) => t`Remove ${name}`;
export const removeChipLabel = (name: string) => t`Remove ${name} from the list`;
