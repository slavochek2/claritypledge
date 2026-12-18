/**
 * @file RoomSide.tsx
 * @description P1857 (D12, D13, D17): what opens beside the call on a desktop and over it on a phone: the chat (with the
 * round in its place), the people list, Record, More and "Who should listen?". One of them is on screen at a time. A request
 * to you stands over it on a desktop (D56).
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { MeetingPeoplePanel } from '@/app/pages/chat/meeting/MeetingPeoplePanel';
import { CallChatPanel } from '../CallChatPanel';
import { CallRecordPanel } from '../CallRecordPanel';
import type { TranscribeAction } from '../CallControls';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';
import { CallMoreSheet } from './CallMoreSheet';
import { duoOnStage, roomStageShows } from '../duo-layout';
import { RequestAnnounced } from './RequestAnnounced';
import { WhoListensSheet } from './WhoListensSheet';
import { RequestOverPanel } from './RoomStepCard';
import type { RoomPanels } from './use-room-sheets';

export function RoomSide({ ctx, model, userId, authors, game, transcribe, panels, isDesktop, chatOpen, panelOpen, chatProps }: {
  ctx: CallContextValue;
  model: ScreenModel;
  userId: string;
  authors: Record<string, ChatAuthor>;
  game: RoomGame;
  transcribe: TranscribeAction | null;
  panels: RoomPanels;
  isDesktop: boolean;
  chatOpen: boolean;
  /** Something is open here, so it has the filled button (D19). */
  panelOpen: boolean;
  chatProps: Parameters<typeof CallChatPanel>[0];
}) {
  const { sheets, people, record, covering, closeWho } = panels;
  const { whoTopic, askPerson } = game.ask;
  return (
    <>
      {/* P1777: hidden, never unmounted, under what covers it, so a round and unfinished text keep their state. P1857 D46:
          and closed while a point or story is being chosen, so the choice is there again when the panel opens. */}
      {(chatOpen || game.listening.drafting) && (
        <div className={covering || !chatOpen ? 'hidden' : 'contents'}><CallChatPanel {...chatProps} mobileDrawer={!isDesktop} covered={covering || !chatOpen} /></div>
      )}
      {people.open && <MeetingPeoplePanel people={people.list} onClose={people.close} mobileDrawer={!isDesktop} conversationId={model.conversationId} chat={model.chat} />}
      {record.open && ctx.recording && <CallRecordPanel conversationId={model.conversationId} recording={ctx.recording} transcribe={transcribe} onClose={record.close} asDialog={!isDesktop} />}
      <CallMoreSheet ctx={ctx} transcribe={transcribe} listening={game.listening} userId={userId} authorNames={game.authorNames} isDesktop={isDesktop} duoSwitch={isDesktop && roomStageShows(model.mode, game.listening.enabled) && duoOnStage(ctx.call, game.pinnedIds ?? [])} sheets={sheets} onRecord={record.show} onOpenRound={(rootId) => { sheets.hide(); game.openThreadInCall(rootId); }} />
      {whoTopic && <WhoListensSheet tiles={ctx.call.tiles} userId={userId} authors={authors} authorNames={game.authorNames} optedInIds={game.listening.optedInIds} isDesktop={isDesktop} onClose={closeWho} onSend={(id) => askPerson(id, whoTopic)} />}
      <RequestAnnounced game={game} userId={userId} />
      {isDesktop && <RequestOverPanel game={game} userId={userId} authors={authors} conversationId={model.conversationId} quiet={panelOpen} />}
    </>
  );
}
