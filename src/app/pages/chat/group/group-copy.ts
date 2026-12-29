/**
 * @file group-copy.ts
 * @description P1800: the words of the group UI. All placeholders ([FOUNDER DECISION: copy] in the spec's UI Contract).
 */
export const GROUP_COPY = {
  newGroup: 'New group',
  namePlaceholder: 'Group name (optional)',
  next: 'Next',
  addPeople: 'Add people',
  create: 'Create',
  inGroup: 'In group',
  rename: 'Rename',
  members: 'Members',
  remove: 'Remove',
  leaveGroup: 'Leave group',
  inviteLink: 'Invite link',
  save: 'Save',
  search: 'Search people',
  noOne: 'Search for someone by @handle, or share My code',
  createFailed: "Couldn't create the group. Please try again.",
  addFailed: "Couldn't add people. Please try again.",
  limit: "You've reached today's limit of new chats. Try again tomorrow.",
  nothingCreated: "Nobody could be added, so the group wasn't created. Choose someone else or try again.",
  renameFailed: "Couldn't rename the group. Please try again.",
  removeFailed: "Couldn't remove them. Please try again.",
  removeTitle: (name: string) => `Remove ${name}?`, // [FOUNDER DECISION: copy]
  removeBody: 'They will no longer see this group or its messages.', // [FOUNDER DECISION: copy]
  eventFallback: 'Group updated',
  leaveTitle: (name: string | null) => (name ? `Leave "${name}"?` : 'Leave this group?'), // [FOUNDER DECISION: copy]
  limitPartial: (n: number) => `Added ${n} ${n === 1 ? 'person' : 'people'}. Today's limit of new chats held the rest back. Send them the invite link.`, // [FOUNDER DECISION: copy]
  alreadyIn: 'Everyone you picked is already in the group.', // [FOUNDER DECISION: copy]
  membersCount: (n: number) => `Members · ${n}`, // P1857 D125 (founder): without "of 100000"
  creator: 'Admin', // P1952 (founder, 2026-12-29): "Creator" reads as something else
  memberLine: (n: number) => `${n} ${n === 1 ? 'member' : 'members'}`, // P1952 [FOUNDER DECISION: copy]
} as const;

export const NAME_MAX = 60;
/** P1892: groups have no size limit; the server takes at most this many people in one Create or Add (_circle_people_check). */
export const PICK_MAX = 20;

/** One line for everyone refused, shown to the adder only. */
export const cantBeAddedLine = (names: string[]): string => `${names.join(', ')} can't be added`;
export const removeLabel = (name: string) => `Remove ${name}`;
export const removeChipLabel = (name: string) => `Remove ${name} from the list`;
