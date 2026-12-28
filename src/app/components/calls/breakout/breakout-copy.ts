/** @file breakout-copy.ts @description P1908: every word of the breakout rooms. [copy] Approved by the founder 2026-12-28; the place
 *  everyone returns to is "the main room", never "the main call". */
import { LAST_SECONDS, ROOMS_MAX, ROOMS_MIN } from '@/lib/calls/breakout';

const minutes = (seconds: number) => {
  const m = Math.ceil(seconds / 60);
  return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
};
const secs = (n: number) => `${n} ${n === 1 ? 'second' : 'seconds'}`;
/** The top bar's short time: "18 min", in the last seconds "25 s". */
const short = (left: number) => (left <= LAST_SECONDS ? `${left} s` : `${Math.ceil(left / 60)} min`);

export const BREAKOUT_COPY = {
  title: 'Breakout rooms',
  setUp: 'Set up breakout rooms',
  rooms: 'rooms',
  roomCount: 'Number of rooms',
  countRule: `Must be between ${ROOMS_MIN} and ${ROOMS_MAX}`,
  fewer: 'One room fewer',
  more: 'One room more',
  addTimer: '+ Timer',
  editTime: 'Edit time',
  timer: 'Timer',
  minutes: 'Minutes',
  seconds: 'Seconds',
  removeTimer: 'Remove the timer',
  timerLine: 'Rooms will close automatically when the timer ends',
  timerRule: 'Must be between 1 and 180 minutes',
  assign: 'Assign rooms',
  assignHint: 'Type a name or drag it to move it between breakout rooms',
  emptyList: 'Type a name or drag it here',
  emptyRoom: 'No one is in the room',
  mainRoom: 'Main room',
  roomName: (n: number) => `Name of room ${n}`,
  defaultName: (n: number) => `Breakout ${n}`,
  addTo: (room: string) => `Add someone to '${room}'`,
  shuffle: 'Shuffle',
  clear: 'Clear',
  cancel: 'Cancel',
  openRooms: 'Open rooms',
  join: 'Join',
  joinRoom: (room: string) => `Join '${room}'`,
  choose: 'Let people choose their room',
  editRooms: 'Edit rooms',
  save: 'Save changes',
  closeRooms: 'Close rooms',
  closeNow: 'Close rooms now',
  moveTo: 'Move to',
  moveSomeone: (name: string, place: string) => `${name}, in ${place}. Move to another room`,
  toMain: (name: string) => `Move ${name} to the main room`,
  deleteRoom: (room: string) => `Delete '${room}'`,
  here: 'In the room',
  assignedTo: (room: string) => `Assigned to '${room}', not there yet`,
  youAreHere: 'You are here',
  newMessage: 'New message',
  openThread: 'Open thread',
  timeLeft: short,
  /** What a screen reader hears for the room's part of the top bar, which opens the list of rooms. */
  openList: (room: string | null, left: number | null) => `Breakout rooms${room ? `: you are in '${room}'` : ''}${left === null ? '' : `, ending in ${left <= LAST_SECONDS ? secs(left) : minutes(left)}`}`,
  closeList: 'Close the list of breakout rooms',
  inviteTitle: 'Join a breakout room',
  inviteText: (room: string) => `You've been invited to join '${room}'. You can return to the main room at any time.`,
  notNow: 'Not now',
  joining: (room: string) => `Joining '${room}'`,
  returning: 'Returning to the main room',
  slow: 'Your connection is slow. Still trying…',
  lastLine: "When the rooms close, you'll move to the main room and your mic and camera will be turned off.",
  returnToMain: 'Return to main room',
  /** A message someone wrote in a room. */
  roomMessage: (room: string, name: string, words: string) => `${room} · ${name}: ${words}`,
  noWords: 'Attachment',
  closeTitle: 'Close all breakout rooms?',
  closeText: (left: number) => `Everyone will be returned to the main room in ${secs(left)}`,
  closeAll: 'Close all rooms',
  backTitle: "You're back in the main room",
  backText: "Your breakout room has closed and you've been moved to the main room. Your microphone and camera are turned off.",
  gotIt: 'Got it',
  joinFailed: (room: string, now: string | null) => `Could not join '${room}'. You are in ${now ? `'${now}'` : 'the main room'}.`,
  joinRefused: 'The host has turned off choosing a room.',
  someone: 'Someone',
  upgrade: 'Breakout rooms are part of Premium.',
  refused: {
    not_host: 'Only the host of the call can do this.',
    upgrade: 'Breakout rooms are part of Premium.',
    already_open: 'Breakout rooms are already open.',
    closed: 'The breakout rooms have closed.',
    failed: 'That did not work. Try again.',
  },
} as const;
