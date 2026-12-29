/** @file breakout-copy.ts @description P1908: every word of the breakout rooms. [copy] Approved by the founder 2026-12-28; the place
 *  everyone returns to is "the main room", never "the main call". */
import { plural, t } from '@lingui/core/macro';
import { copyOf } from '@/i18n/copy';
import { LAST_SECONDS, ROOMS_MAX, ROOMS_MIN } from '@/lib/calls/breakout';

const minutesLeft = (seconds: number) => Math.ceil(seconds / 60);
/** The top bar's short time: "18 min", in the last seconds "25 s". */
const short = (left: number) => {
  const min = minutesLeft(left);
  return left <= LAST_SECONDS ? t`${left} s` : t`${min} min`;
};

/* Two quotes in a row are one on screen: a single one right before a value would hide it. */
/** Whole sentences, not pieces put together: another language orders and bends the words its own way. */
function openList(room: string | null, left: number | null): string {
  if (left === null) return room ? t`Breakout rooms: you are in ''${room}''` : t`Breakout rooms`;
  if (left <= LAST_SECONDS) {
    return room
      ? t`Breakout rooms: you are in ''${room}'', ending in ${plural(left, { one: '# second', other: '# seconds' })}`
      : t`Breakout rooms, ending in ${plural(left, { one: '# second', other: '# seconds' })}`;
  }
  const min = minutesLeft(left);
  return room
    ? t`Breakout rooms: you are in ''${room}'', ending in ${plural(min, { one: '# minute', other: '# minutes' })}`
    : t`Breakout rooms, ending in ${plural(min, { one: '# minute', other: '# minutes' })}`;
}

export const BREAKOUT_COPY = copyOf(() => ({
  title: t`Breakout rooms`,
  setUp: t`Set up breakout rooms`,
  rooms: t`rooms`,
  roomCount: t`Number of rooms`,
  countRule: t`Must be between ${ROOMS_MIN} and ${ROOMS_MAX}`,
  fewer: t`One room fewer`,
  more: t`One room more`,
  addTimer: t`+ Timer`,
  editTime: t`Edit time`,
  timer: t`Timer`,
  minutes: t`Minutes`,
  seconds: t`Seconds`,
  removeTimer: t`Remove the timer`,
  timerLine: t`Rooms will close automatically when the timer ends`,
  timerRule: t`Must be between 1 and 180 minutes`,
  assign: t`Assign rooms`,
  assignHint: t`Type a name or drag it to move it between breakout rooms`,
  emptyList: t`Type a name or drag it here`,
  emptyRoom: t`No one is in the room`,
  mainRoom: t`Main room`,
  roomName: (n: number) => t`Name of room ${n}`,
  defaultName: (n: number) => t`Breakout ${n}`,
  addTo: (room: string) => t`Add someone to ''${room}''`,
  shuffle: t`Shuffle`,
  clear: t`Clear`,
  cancel: t`Cancel`,
  openRooms: t`Open rooms`,
  join: t`Join`,
  joinRoom: (room: string) => t`Join ''${room}''`,
  choose: t`Let people choose their room`,
  editRooms: t`Edit rooms`,
  save: t`Save changes`,
  closeRooms: t`Close rooms`,
  closeNow: t`Close rooms now`,
  moveTo: t`Move to`,
  moveSomeone: (name: string, place: string) => t`${name}, in ${place}. Move to another room`,
  toMain: (name: string) => t`Move ${name} to the main room`,
  deleteRoom: (room: string) => t`Delete ''${room}''`,
  here: t`In the room`,
  assignedTo: (room: string) => t`Assigned to ''${room}'', not there yet`,
  youAreHere: t`You are here`,
  newMessage: t`New message`,
  openThread: t`Open thread`,
  timeLeft: short,
  /** What a screen reader hears for the room's part of the top bar, which opens the list of rooms. */
  openList,
  closeList: t`Close the list of breakout rooms`,
  inviteTitle: t`Join a breakout room`,
  inviteText: (room: string) => t`You've been invited to join ''${room}''. You can return to the main room at any time.`,
  notNow: t`Not now`,
  joining: (room: string) => t`Joining ''${room}''`,
  returning: t`Returning to the main room`,
  slow: t`Your connection is slow. Still trying…`,
  lastLine: t`When the rooms close, you'll move to the main room and your mic and camera will be turned off.`,
  returnToMain: t`Return to main room`,
  /** A message someone wrote in a room. */
  roomMessage: (room: string, name: string, words: string) => `${room} · ${name}: ${words}`,
  noWords: t`Attachment`,
  closeTitle: t`Close all breakout rooms?`,
  closeText: (left: number) => t`Everyone will be returned to the main room in ${plural(left, { one: '# second', other: '# seconds' })}`,
  closeAll: t`Close all rooms`,
  backTitle: t`You're back in the main room`,
  backText: t`Your breakout room has closed and you've been moved to the main room. Your microphone and camera are turned off.`,
  gotIt: t`Got it`,
  joinFailed: (room: string, now: string | null) => (now ? t`Could not join ''${room}''. You are in ''${now}''.` : t`Could not join ''${room}''. You are in the main room.`),
  joinRefused: t`The host has turned off choosing a room.`,
  someone: t`Someone`,
  upgrade: t`Breakout rooms are part of Premium.`,
  refused: {
    not_host: t`Only the host of the call can do this.`,
    upgrade: t`Breakout rooms are part of Premium.`,
    already_open: t`Breakout rooms are already open.`,
    closed: t`The breakout rooms have closed.`,
    failed: t`That did not work. Try again.`,
  },
} as const));
