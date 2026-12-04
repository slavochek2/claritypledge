/**
 * @file use-round-names.ts
 * @description P1767: the round's two names are read even when the chat has not met them (no message from them on
 * screen), so a question never says "Participant".
 */
import { useContext, useEffect } from 'react';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { ChatContext } from '../chat-state';

export function useRoundNames(round: ListeningRound | null) {
  const ensureAuthors = useContext(ChatContext)?.ensureAuthors;
  const speakerId = round?.speakerId;
  const listenerId = round?.listenerId;
  useEffect(() => {
    if (speakerId && listenerId) ensureAuthors?.([speakerId, listenerId]);
  }, [ensureAuthors, speakerId, listenerId]);
}
