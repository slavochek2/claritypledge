/**
 * @file call-context.ts
 * @description P1711 D8: the tab's one room call, as components read it. The provider is call-provider.tsx (a .ts file
 * for the context object keeps Fast Refresh working).
 */
import { createContext, useContext } from 'react';
import type { JoinOptions, UseCall } from '@/lib/calls/use-call';
import type { ChatCall, ChatCallEndReason } from '@/app/data/chat-calls';
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import type { Breakouts } from './use-breakouts';
import type { DirectFlow } from './use-direct-call-flow';
import type { CallRecording, UploadProgress } from './use-call-recording';
import type { UploadView } from '@/app/components/calls/use-upload-view';

export interface CallContextValue {
  /** The call's state machine (status, tiles, mute, camera...). */
  call: UseCall;
  /** P1809: the signed-in account is a guest's held account (meeting only); its screens offer the sign-up and no profile links. */
  held?: boolean;
  /** The signed-in account, or null. Answers read for one account (whether a chat offers the call) are not shown to the
   * next (review round 14, GLM 6). */
  account: string | null;
  /** The chat this tab's call belongs to, from the press of Call until the call has ended; null otherwise. */
  conversationId: string | null;
  /** The chat of the last Call press, kept after the call has ended so its end message shows where the call was (review
   * round 6, Gemini 1: kept here, not per component, so a remount or the bar mounting later still knows it). Null until the
   * first press and after sign-out. */
  lastConversationId: string | null;
  /** Why the server ended this tab's last call, when the engine said the room was deleted and the row could be read. */
  endReason: ChatCallEndReason | null;
  /** P1865: the call this tab joined, from its pass (null before and after). The host's controls name the call, not the chat. */
  callId?: string | null;
  /** P1865: the server confirmed that the host removed this person from the call just ended (or refused their pass for it). */
  removedByHost?: boolean;
  /** Running calls this tab knows of, by chat (rows read on open and delivered live). Ended ones are removed. */
  running: ReadonlyMap<string, ChatCall>;
  /** Re-reads one chat's running call now (a chat was opened). */
  readChat: (conversationId: string) => void;
  /** Starts or joins this chat's call; in a call elsewhere, leaves that one first ("switch to this call"). */
  start: (conversationId: string, opts?: JoinOptions) => Promise<void>;
  /** `afterLeave`: the person pressed Leave on the call screen (P1777 D3): the screen stays, with Rejoin. */
  leave: (opts?: { afterLeave?: boolean }) => Promise<void>;
  /** P1777 D3: the call the person just left from the call screen, until they act; null otherwise. Holds no connection,
   *  microphone or camera. `ended` once this tab knows the call has ended (its live call state). */
  left: LeftCall | null;
  /** Joins the left call again, with the microphone and camera as they were. */
  rejoin: () => Promise<void>;
  /** Closes the after-leaving screen. */
  closeLeft: () => void;
  /** The chat whose call panel is on screen now (its pane is shown, not hidden behind a thread on a narrow screen); the
   * bar hides for that chat only (review round 6, Opus M1: a path check hid the bar inside a thread, where no panel shows). */
  panelShown: string | null;
  /** The panel reports itself on or off screen for its chat. */
  showPanel: (conversationId: string, shown: boolean) => void;
  /** Where the call bar may draw (review round 7, Opus H1: drawn above the layout it sat under the fixed sidebar and nav,
   * and made the full-height screens taller than the screen). A `layout` slot is inside the layout's column; a `page` slot
   * is a full-height page's own column (the live session), and while one is mounted the layout's slot draws nothing. With
   * no slot at all, the fallback at the root draws it. */
  barSlots: { layout: number; page: number };
  /** Counts a slot in; returns the call that counts it out. */
  registerBarSlot: (kind: 'layout' | 'page') => () => void;
  /** True once the person pressed OK on the last end message; the next Call press clears it. */
  dismissed: boolean;
  /** Hides the last end message (review round 5: clearing only the reason left the message on screen). */
  dismiss: () => void;
  /** "{name} is transcribing" for the call's chat (D10), read every 15 s while visible; null when nobody is, and undefined
   *  while the call is up and its first read has not answered yet. */
  live: ChatLiveTranscription | null | undefined;
  /** D16-D23: direct calls (ringing both ways, the answered call, every unended call I may see). */
  direct: DirectFlow;
  /** Rings the other person of a direct chat (D22): audio, or video with the caller's camera. */
  ring: (conversationId: string, video: boolean) => void;
  /** D24: the call screen covers the window (true) or is minimised to the strip (false). */
  screenOpen: boolean;
  setScreenOpen: (open: boolean) => void;
  /** P1918: the chat of an answered direct call about to join (asking whether it is recorded): Connecting… already shows. */
  opening?: string | null;
  /** P1908: the call's breakout rooms and this person's place in them. */
  breakouts?: Breakouts;
  /** P1799: this device's part in the call's studio recording. */
  recording: CallRecording;
  /** P1799: what is left to upload after a call; null in a call and when nothing is left. */
  upload: UploadView | null;
  /** P1799: recorded video of this person still to upload from this browser (the exit screen, §6). */
  uploads: UploadProgress;
}

export interface LeftCall {
  conversationId: string;
  muted: boolean;
  cameraOn: boolean;
  ended: boolean;
  /** P1793: the direct call left (Rejoin goes back to this call only); null for a group or event call. */
  directCallId: string | null;
  /** P1793: the engine lost the connection (a direct call): the screen says so, with Rejoin. */
  lost: boolean;
}

export const CallContext = createContext<CallContextValue | null>(null);

/** Null outside the provider (signed out, an embedded page, a test that does not mount it): no call surface renders. */
export function useRoomCall(): CallContextValue | null {
  return useContext(CallContext);
}

/** P1809 D11: a guest's call screen cannot be closed while their call is on (the screen after it can). */
export function guestStaysInCall(ctx: CallContextValue | null): boolean {
  return ctx?.held === true && callBusy(ctx.call.status);
}

/** In a call, joining one, or ending one (the microphone is held). */
export function callBusy(status: UseCall['status']): boolean {
  return status === 'joining' || status === 'in-call' || status === 'reconnecting' || status === 'leaving';
}
