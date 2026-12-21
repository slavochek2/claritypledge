/**
 * @file use-return-bar-shown.ts
 * @description P1857 round 7, D103: whether the bar's "Return to call" is on screen. The bar's strip (CallBar.tsx) and the transcript page, which leaves out its
 * own Back while that way back is there, read the same rule here, so the two cannot disagree. A failed call's end message has no way back, so it does not count.
 */
import { useContext } from 'react';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { screenModel } from './call-screen-model';
import { useNow } from './call-ui-kit';

/** The strip draws for this model: an ended or refused call draws none. */
export const stripDraws = (model: ReturnType<typeof screenModel>): model is NonNullable<ReturnType<typeof screenModel>> => !!model && model.mode !== 'ended' && model.mode !== 'refused';

/** The bar tries the strip: the call screen is not open and a call is busy or ringing out. */
export const stripCandidate = (ctx: CallContextValue | null): ctx is CallContextValue =>
  !!ctx && !ctx.screenOpen && (callBusy(ctx.call.status) || !!ctx.direct.outgoing);

export function useReturnBarShown(): boolean {
  const ctx = useRoomCall();
  const chat = useContext(ChatContext);
  const candidate = chat !== null && chat !== undefined && stripCandidate(ctx);
  // The bar draws only once session recording is off (CallBar); the same switch, so both read one moment.
  const recordingOff = useRecordingOff(candidate);
  const now = useNow(candidate);
  return candidate && recordingOff && !!chat && stripDraws(screenModel(ctx as CallContextValue, chat.chats, now));
}
