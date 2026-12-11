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
  placesFailed: "Couldn't load the group. Please try again.",
  nameLoadFailed: "Couldn't load the group name. Please try again.",
  removeTitle: (name: string) => `Remove ${name}?`, // [FOUNDER DECISION: copy]
  removeBody: 'They will no longer see this group or its messages.', // [FOUNDER DECISION: copy]
  eventFallback: 'Group updated',
} as const;

export const NAME_MAX = 60;

/** One line for everyone refused, shown to the adder only. */
export const cantBeAddedLine = (names: string[]): string => `${names.join(', ')} can't be added`;
export const removeLabel = (name: string) => `Remove ${name}`;
export const removeChipLabel = (name: string) => `Remove ${name} from the list`;
