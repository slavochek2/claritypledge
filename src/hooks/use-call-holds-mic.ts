/**
 * @file use-call-holds-mic.ts
 * @description P1711 D2: true while a call holds this tab's microphone. Components that record (dictation, voice notes,
 * the live session and explain-back record controls) hide their controls while it is true.
 */
import { useSyncExternalStore } from 'react';
import { callHoldsMic, subscribeCallHoldsMic } from '@/lib/audio/mic-owner';

export function useCallHoldsMic(): boolean {
  return useSyncExternalStore(subscribeCallHoldsMic, callHoldsMic, () => false);
}
