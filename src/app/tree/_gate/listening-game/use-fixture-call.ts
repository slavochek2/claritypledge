/**
 * @file use-fixture-call.ts
 * @description The gate fixture's stand-in for what a real call gives the call screen: the call context, the round's place
 * and the asking, over fake people. What the person presses really opens, folds and closes; nothing is sent.
 */
import { useMemo, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { isInRoundPair } from '@/app/data/call-listening-game';
import type { RoomGame } from '@/app/components/calls/use-call-listening-wiring';
import { pinnedPairIds } from '@/app/components/calls/call-stage-listening';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import { roundState } from '@/app/components/calls/room/room-step';
import { useRoomAsk } from '@/app/components/calls/use-room-ask';
import type { CallTile } from '@/lib/calls/use-call';
import { AUTHOR_NAMES, makeFakeCall } from './fixture-data';

export function useFixtureWiring(listening: ListeningGameState, userId: string, tiles: CallTile[], watching = false): RoomGame {
  const [foldedOn, setFoldedOn] = useState<string | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(watching ? 'root-msg-1' : null);
  const [principleOpen, setPrincipleOpen] = useState(false);
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const participantIds = useMemo(() => tiles.map((t) => t.identity), [tiles]);
  const ask = useRoomAsk({ listening, userId, participantIds, authorNames: AUTHOR_NAMES, principleOpen, setPrincipleOpen, isDesktop });
  const open = listening.openRound;
  const own = open && isInRoundPair(open, userId) ? open : null;
  const stepKey = own ? `${own.id}:${roundState(listening, own, userId)}` : null;
  const openThreadInCall = (rootId: string) => setActiveThreadId(rootId);
  return {
    listening,
    choosing: listening.drafting,
    ask,
    round: { rootId: own?.threadRootId ?? null, stepKey, folded: stepKey !== null && foldedOn === stepKey, fold: () => setFoldedOn(stepKey), unfold: () => setFoldedOn(null) },
    authorNames: AUTHOR_NAMES,
    activeThreadId,
    setActiveThreadId,
    openRoundThreadId: open?.threadRootId ?? null,
    principleOpen,
    setPrincipleOpen,
    tileNotices: {},
    showTileNotice: () => undefined,
    openThreadInCall,
    showChat: () => setActiveThreadId(null),
    closeSheet: () => setActiveThreadId(null),
    listeningCtxValue: {
      game: listening,
      authorNames: AUTHOR_NAMES,
      openThreadInCall,
      canAsk: !open,
      askName: tiles.length === 2 ? AUTHOR_NAMES['user-id-2'] ?? null : null,
      startFromPoint: () => undefined,
      startFromStory: () => undefined,
      openTopicPicker: () => undefined,
      onPublishedInCall: () => true,
      openMeetingChat: undefined,
      meetingChatId: undefined,
    },
    pinnedNow: pinnedPairIds(open),
    pinnedIds: pinnedPairIds(open),
  };
}

const none = () => undefined;

/** `recording`: a live recording another device makes, so the top bar's label is the real one. */
export function useFixtureContext(tiles: CallTile[], withRecording: boolean, sharer?: 'me' | 'them' | 'screen'): CallContextValue {
  return useMemo(() => ({
    call: makeFakeCall(tiles, sharer),
    conversationId: null,
    lastConversationId: 'conv-id-1',
    direct: { preview: null, cameraRefused: false, preMuted: false, preCameraOn: false, togglePreMute: none, togglePreCamera: none, accept: none, decline: none, closeOutgoing: none },
    dismiss: none,
    recording: {
      snapshot: { live: withRecording ? { recordingId: 'recording-id-1' } : null, mine: { kind: withRecording ? 'cannot' : 'idle', reason: 'phone' }, others: [] },
      canRecord: true,
      onPhone: false,
      mayNotSurvive: false,
      start: async () => ({ ok: true }),
      stop: async () => true,
    },
  }) as unknown as CallContextValue, [tiles, withRecording, sharer]);
}
