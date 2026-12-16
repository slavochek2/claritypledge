/**
 * @file call-bar-options.ts
 * @description P1863 stage 1: the choices the /tree/call-bar prototype offers, kept in the address so a view can be shared.
 * Fake data only. [FOUNDER DECISION: version, colour, button look, muted look, words.]
 */
export type Version = 'today' | 'a' | 'b' | 'c';
export type Colour = 'green' | 'blue';
export type ButtonLook = 'filled' | 'border';
export type MutedLook = 'white' | 'border';
export type CallState = 'normal' | 'muted' | 'reconnecting' | 'ringing' | 'transcribing' | 'waiting' | 'nomic' | 'lost' | 'ended' | 'long';
export type PageKind = 'chat' | 'room' | 'live' | 'principle' | 'ordinary';
export type CallKind = 'video' | 'audio';
export type Width = '375' | '320' | 'desktop';

export interface Choice<T extends string> { id: T; label: string }

export const VERSIONS: readonly (Choice<Version> & { how: string })[] = [
  { id: 'today', label: 'Today', how: 'For comparison: "Tap to return" in small print, and a short bar in the transcribe room.' },
  { id: 'a', label: 'A. Clear button', how: 'A visible "Return to call" button with an arrow. On a phone it needs a second line.' },
  { id: 'b', label: 'B. Arrow on the left', how: 'Picked. A thin bar with the words. Everything except Mute and Leave returns to the call.' },
  { id: 'c', label: 'C. Bar plus small picture', how: 'The bar of A. On a desktop, the other person also stays in the corner; press the picture to return.' },
];
export const COLOURS: readonly Choice<Colour>[] = [{ id: 'green', label: 'Green' }, { id: 'blue', label: 'Blue' }];
export const BUTTON_LOOKS: readonly Choice<ButtonLook>[] = [{ id: 'border', label: 'White text, white border' }, { id: 'filled', label: 'Filled blue' }];
export const MUTED_LOOKS: readonly Choice<MutedLook>[] = [{ id: 'white', label: 'White (today)' }, { id: 'border', label: 'White border' }];
export const CALL_KINDS: readonly Choice<CallKind>[] = [{ id: 'video', label: 'Video' }, { id: 'audio', label: 'No video' }];
export const WIDTHS: readonly Choice<Width>[] = [{ id: '375', label: 'Phone 375' }, { id: '320', label: 'Phone 320' }, { id: 'desktop', label: 'Desktop' }];
export const PAGES: readonly Choice<PageKind>[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'room', label: 'Transcribe room' },
  { id: 'live', label: 'Live session' },
  { id: 'principle', label: 'Principle screen' },
  { id: 'ordinary', label: 'Ordinary page' },
];
export const STATES: readonly Choice<CallState>[] = [
  { id: 'normal', label: 'In the call' },
  { id: 'muted', label: 'Muted' },
  { id: 'reconnecting', label: 'Reconnecting' },
  { id: 'ringing', label: 'Ringing' },
  { id: 'transcribing', label: 'Someone transcribing' },
  { id: 'waiting', label: 'Someone waiting' },
  { id: 'nomic', label: 'Microphone lost' },
  { id: 'lost', label: 'Connection lost' },
  { id: 'ended', label: 'Call ended' },
  { id: 'long', label: 'Long name' },
];

export const RETURN_WORDS = 'Return to call';
export const CALL_NAME = 'Test Person';
export const LONG_NAME = 'Example Reading Group for People with Remarkably Long Chat Names';

/** `seconds`: the running timer. */
export function statusText(state: CallState, seconds: number): string {
  if (state === 'ringing') return 'Ringing…';
  if (state === 'reconnecting') return 'Reconnecting…';
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The id from the address when it is one of the choices, otherwise the first choice. */
export function pick<T extends string>(choices: readonly Choice<T>[], value: string | null, fallback: T): T {
  return choices.find((c) => c.id === value)?.id ?? fallback;
}
