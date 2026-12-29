/**
 * @file CallStage.tsx
 * @description The middle of the call screen, the people. P1857 (D2, D3): two people, a group in pages, and a round's pair
 * large with everyone else in a strip. Nothing on it scrolls; the pictures share the height there is.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { RecordingUploadCard } from './RecordingUploadNotice';
import { useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import { useSwipePager } from './use-swipe-pager';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CallTileView } from './call-tile';
import { CallRings } from './CallRings';
import { roomStageShows, useDuoLayout } from './duo-layout';
import { StreamVideo, TrackVideo } from './CallVideo';
import { PictureRoom } from './PictureRoom';
import { evenGrid } from './even-grid';
import { phoneCameraRatio, useRoom } from './picture-fit';
import { CornerBars } from './ConnectionBars';
import { MutedMark } from './MutedMark';
import type { ScreenModel } from './call-screen-model';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { DESKTOP_QUERY, useMediaQuery } from '@/app/hooks/use-media-query';
import type { RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { buildTileListeningProps, callRoleCardSide, tileCardSide, type StageListeningExtras } from './call-stage-listening';
import { CallRoleCard } from './call-role-card';
import { RoleCardPair } from './RoleCardPair';
import { MeetingHoursUsed } from '@/app/components/plans/MeetingHoursUsed';
import { ThinRow } from './ThinRow';
import { SharedStage } from './CallShareStage';
import { BELOW_TOP_BAR } from './room/room-style';

function Portrait({ model, tile, arrives = false, onOk }: { model: ScreenModel; tile?: CallTile; arrives?: boolean; onOk?: () => void }) {
  const other = model.chat?.kind === 'dm' ? model.chat.other : null;
  return (
    // P1918 D6: `arrives`, the picture was not on screen before, so it fades in; it stays as it is from ringing to
    // "Connecting…" and to an outcome. `isolate` keeps the rings above the screen's ground and behind what follows.
    <div data-testid="call-portrait" className={cn('isolate flex flex-col items-center gap-4 px-6 text-center', arrives && 'call-fade-in')}>
      <span className={cn('relative flex rounded-full', tile?.isSpeaking && 'ring-4 ring-blue-500 ring-offset-4 ring-offset-neutral-900')}>
        {model.mode === 'ringing' && <CallRings />}
        <PersonAvatar
          person={{ name: model.name, avatarUrl: other?.avatarUrl ?? null, avatarColor: other?.avatarColor ?? undefined, hasPledged: false }}
          size="lg"
          className="!h-28 !w-28 !text-4xl"
        />
      </span>
      {model.ownHoursUsed && <div data-testid="call-screen-message" className="max-w-sm text-base text-white"><MeetingHoursUsed who="own" dark onFollow={onOk} /></div>}
      {model.message && !model.ownHoursUsed && (
        // P1805 review: only the alert part is announced; a countdown sits beside it as a timer, which is not read out on
        // every tick (an assertive region re-announced each second for up to 15 minutes).
        <p data-testid="call-screen-message" className="max-w-sm text-balance text-base text-white">
          <span role="alert">{model.message}</span>
          {model.messageTimer && <> <span role="timer" data-testid="call-screen-timer" className="tabular-nums">{model.messageTimer}</span></>}
        </p>
      )}
    </div>
  );
}

/** R3: the room your own small picture has on a phone. Your whole picture shows in its own shape, 144 px on its longer side
 *  (round 11, D122: a wide camera stood in the room of an upright one, about 80 x 45 px). */
const SELF_ROOM = 'h-36 w-36 landscape:h-20';
/** P1909: it stands clear of the phone's own bottom bar, which the stage reaches while the controls are hidden. */
const SELF_VIEW = { phone: cn('absolute bottom-[calc(0.5rem+var(--edge-bottom,0px))] right-2 max-h-[62%]', SELF_ROOM), phoneOff: 'absolute bottom-[calc(0.5rem+var(--edge-bottom,0px))] right-2 h-28 max-h-[62%] w-20', desktop: 'absolute bottom-3 right-3 aspect-video w-[22%] min-w-44 max-w-72' };

function SelfPicture({ self, video, onPhone }: { self: CallTile; video: NonNullable<CallTile['video']>; onPhone: boolean }) {
  useLanguage();
  const [ratio, setRatio] = useState<number | null>(null);
  return (
    <PictureRoom ratio={ratio ?? (onPhone ? phoneCameraRatio() : null)} corner>
      {(box) => (
        <div style={box} className={cn('relative overflow-hidden rounded-xl border border-white/20 bg-black shadow-lg', !box && 'h-full w-full')}>
          <TrackVideo track={video} mirror onRatio={setRatio} />
          <CornerBars quality={self.quality} name={self.name} onlyWhenWeak={onPhone} />
          {onPhone && self.micMuted && <span className="absolute bottom-1.5 right-1.5 z-10 flex"><MutedMark label={ROOM_CALL_COPY.mutedMark} own /></span>}
        </div>
      )}
    </PictureRoom>
  );
}

function DirectStage({ model, call, isDesktop }: { model: ScreenModel; call: UseCall; isDesktop: boolean }) {
  useLanguage();
  const remote = call.tiles.find((t) => !t.isLocal);
  const self = call.tiles.find((t) => t.isLocal);
  return (
    // P1918 D6: no fade of its own. Each video fades in at its first frame (use-picture-fade.ts); the picture of a person
    // whose camera is off was on the "Connecting…" screen already.
    <div className="relative flex h-full w-full items-center justify-center">
      {remote?.video ? (
        <div className="absolute inset-0" data-testid="call-remote">
          <TrackVideo track={remote.video} className="object-contain" />
        </div>
      ) : (
        <Portrait model={model} tile={remote} />
      )}
      {remote && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[var(--edge-bottom,0px)] top-0">
          <CornerBars quality={remote.quality} name={remote.name} />
          {!isDesktop && remote.micMuted && <span className={cn('absolute bottom-1.5 z-10 flex', remote.quality && remote.quality !== 'unknown' ? 'left-10' : 'left-1.5')}><MutedMark label={ROOM_CALL_COPY.mutedMark} /></span>}
        </div>
      )}
      {self?.video && (
        <div data-testid="call-self-view" className={isDesktop ? SELF_VIEW.desktop : cn('absolute bottom-[calc(0.75rem+var(--edge-bottom,0px))] right-3', SELF_ROOM)}><SelfPicture self={self} video={self.video} onPhone={!isDesktop} /></div>
      )}
    </div>
  );
}

const PHONE_PAGE = 4;
const DESKTOP_PAGE = 9;

/** The other people first, you last: the same order on every stage of a one-on-one, so a round never swaps the two. */
function othersFirst(tiles: CallTile[]): CallTile[] {
  return [...tiles.filter((t) => !t.isLocal), ...tiles.filter((t) => t.isLocal)];
}

/** Your own picture first in a group, so you always find yourself. */
function selfFirst(tiles: CallTile[]): CallTile[] {
  return [...tiles.filter((t) => t.isLocal), ...tiles.filter((t) => !t.isLocal)];
}

type TileOf = (tile: CallTile, options?: { small?: boolean; card?: 'corner' | 'none'; underBar?: boolean; fit?: 'centre' | 'corner'; clearCorner?: boolean; ownOnPhone?: boolean; noMark?: boolean; className?: string }) => ReactNode;

/** D60: on a desktop a picture is never cut by more than a tenth; on a phone it fills its place as before. */
const fitOn = (isDesktop: boolean) => (isDesktop ? 'centre' as const : undefined);

const ARROW = 'flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-30';

function Pager({ page, pages, setPage }: { page: number; pages: number; setPage: Dispatch<SetStateAction<number>> }) {
  useLanguage();
  return (
    <nav data-testid="meeting-pagination" aria-label={t`Participant pages`} className="flex shrink-0 items-center justify-center gap-3">
      <button type="button" data-testid="meeting-page-prev" aria-label={t`Previous`} disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} className={ARROW}><ChevronLeft size={20} aria-hidden="true" /></button>
      <span data-testid="meeting-page-indicator" className="text-xs font-medium tabular-nums text-white/80"><Trans>Page {page + 1} of {pages}</Trans></span>
      <button type="button" data-testid="meeting-page-next" aria-label={t`Next`} disabled={page >= pages - 1} onClick={() => setPage((p) => Math.min(pages - 1, p + 1))} className={ARROW}><ChevronRight size={20} aria-hidden="true" /></button>
    </nav>
  );
}

/** A group with no round: equal tiles, four to a page on a phone and nine on a desktop (D3). */
function GroupPages({ tiles, isDesktop, tileOf }: { tiles: CallTile[]; isDesktop: boolean; tileOf: TileOf }) {
  useLanguage();
  const [page, setPage] = useState(0);
  const size = isDesktop ? DESKTOP_PAGE : PHONE_PAGE;
  const pages = Math.max(1, Math.ceil(tiles.length / size));
  const safe = Math.min(page, pages - 1);
  useEffect(() => { if (page !== safe) setPage(safe); }, [page, safe]);
  const { onTouchStart, onTouchEnd } = useSwipePager(pages, setPage);
  const shown = selfFirst(tiles).slice(safe * size, (safe + 1) * size);
  const cols = shown.length === 1 ? 1 : isDesktop && shown.length > 4 ? 3 : 2;
  const rows = Math.max(1, Math.ceil(shown.length / cols));
  const [roomRef, room] = useRoom<HTMLDivElement>();
  // Round 7, D101: on a desktop every place is a camera's own shape, so a picture and a camera that is off are the same
  // size whatever the window's shape (a wide cell made the pictures small beside a camera that is off, D60).
  const even = isDesktop ? evenGrid(room, cols, rows) : null;
  return (
    <div onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} className="flex h-full min-h-0 flex-col gap-1.5">
      <div ref={roomRef} className="flex min-h-0 flex-1 items-center justify-center">
        <div data-testid="call-group-grid" data-cols={cols} className={cn('grid gap-1.5', !even && 'h-full w-full')} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, ...even }}>
          {/* Alone on a phone your picture runs on under the top bar, so its mark stands below the bar, as in a call of two. */}
          {shown.map((t) => <div key={t.identity} className="min-h-0 min-w-0">{tileOf(t, { underBar: !isDesktop && tiles.length === 1, fit: fitOn(isDesktop) })}</div>)}
        </div>
      </div>
      {pages > 1 && <Pager page={safe} pages={pages} setPage={setPage} />}
    </div>
  );
}

/** A phone's round: the card beside the picture, never on it (D2). Round 2, D24: the card fills the row's height; a row
 *  too low for the role and its job shows the role alone. Round 4, D51: the same card for everyone; round 5, D62: its words
 *  grow with it. Round 9, D115: on a phone under 360 px wide the card is wider, so the whole job fits beside a 72 px picture. */
function RoundRow({ tile, side, tileOf }: { tile: CallTile; side: RoleCardSide | null; tileOf: TileOf }) {
  return (
    <div data-testid="meeting-pinned-tile" className="flex min-h-0 min-w-0 items-stretch gap-1.5">
      <div className="min-w-0 flex-1">{tileOf(tile, { card: 'none' })}</div>
      {side && (
        <div data-testid="tile-role-card" className="relative w-[44%] max-w-[190px] shrink-0 max-[359px]:w-[56%]">
          <CallRoleCard side={side} place="beside" />
        </div>
      )}
    </div>
  );
}

/** The two people of a round, large. */
function RoundPair({ pair, isDesktop, listening, tileOf }: { pair: CallTile[]; isDesktop: boolean; listening?: ListeningGameState; tileOf: TileOf }) {
  useLanguage();
  if (isDesktop) {
    return (
      <RoleCardPair>
        <section data-testid="meeting-pinned-pair" aria-label={t`Pinned participants`} className={cn('grid min-h-0 flex-1 gap-2', pair.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
          {pair.map((t) => <div key={t.identity} data-testid="meeting-pinned-tile" className="flex min-h-0 min-w-0 items-center">{tileOf(t, { fit: 'centre', className: 'aspect-video h-auto max-h-full' })}</div>)}
        </section>
      </RoleCardPair>
    );
  }
  return (
    <section data-testid="meeting-pinned-pair" aria-label={t`Pinned participants`} className={cn('grid min-h-0 flex-1 gap-1.5', pair.length > 1 && 'grid-rows-2')}>
      {pair.map((t) => {
        const role = tileCardSide(listening?.openRound ?? null, t.identity);
        return <RoundRow key={t.identity} tile={t} side={role ? callRoleCardSide(role) : null} tileOf={tileOf} />;
      })}
    </section>
  );
}

/** A group's round: the pair large, everyone else in a strip that scrolls sideways. A phone under 720 px high has no room for
 *  the strip beside the round's sheet (round 7, D102), so everyone else is a thin row of small round pictures there (round 9,
 *  D116: a person in the call is never hidden); a short desktop window keeps the strip (round 7, D100). Round 7, D99: no
 *  bell here; "Remind roles" is in the round's panel and on the line under the top bar. */
function PairAndStrip({ tiles, pairIds, isDesktop, listening, tileOf, authors }: {
  tiles: CallTile[]; pairIds: readonly string[]; isDesktop: boolean; listening?: ListeningGameState; tileOf: TileOf; authors?: Record<string, ChatAuthor>;
}) {
  useLanguage();
  const pair = othersFirst(tiles.filter((t) => pairIds.includes(t.identity)));
  const rest = selfFirst(tiles.filter((t) => !pairIds.includes(t.identity)));
  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <RoundPair pair={pair} isDesktop={isDesktop} listening={listening} tileOf={tileOf} />
      {rest.length > 0 && !isDesktop && <ThinRow tiles={rest} authors={authors} />}
      {rest.length > 0 && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls sideways: the arrow keys need a stop
        <div data-testid="call-strip" role="group" aria-label={LISTENING_GAME_UI.othersHere} tabIndex={0} className={cn('flex shrink-0 gap-1.5 overflow-x-auto p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white max-lg:[@media(max-height:719px)]:hidden')}>
          {/* D131: a phone's strip has no room for words on your own picture. */}
          {rest.map((t) => <div key={t.identity} className={cn('shrink-0', isDesktop ? 'h-24 w-32' : 'h-16 w-14')}>{tileOf(t, { small: true, fit: fitOn(isDesktop), ownOnPhone: !isDesktop && t.isLocal, noMark: !isDesktop && t.isLocal })}</div>)}
        </div>
      )}
    </div>
  );
}

/** Two people and no round: on a phone the other person fills the stage and you stand small in its corner (D2). */
/** P1857 round 2, D35: on a desktop, as on a phone, the other person large and you in the bottom-right corner (Google
 *  Meet's floating self-view), unless this device chose side by side in More; side by side keeps you on the right. */

function Duo({ tiles, isDesktop, tileOf }: { tiles: CallTile[]; isDesktop: boolean; tileOf: TileOf }) {
  useLanguage();
  const [theirs, mine] = othersFirst(tiles);
  const layout = useDuoLayout();
  if (!theirs || !mine) return null;
  if (isDesktop && layout === 'side-by-side') {
    return (
      <div data-testid="call-duo" data-layout="side-by-side" className="grid h-full min-h-0 grid-cols-2 gap-2">
        {[theirs, mine].map((t) => <div key={t.identity} className="flex min-h-0 min-w-0 items-center">{tileOf(t, { fit: 'centre', className: 'aspect-video h-auto max-h-full' })}</div>)}
      </div>
    );
  }
  return (
    <div data-testid="call-duo" data-layout={isDesktop ? 'spotlight' : undefined} className="relative h-full">
      {tileOf(theirs, { clearCorner: true, underBar: !isDesktop, fit: fitOn(isDesktop) })}
      <div data-testid="call-self-view" className={isDesktop ? SELF_VIEW.desktop : mine.video ? SELF_VIEW.phone : SELF_VIEW.phoneOff}>{tileOf(mine, { small: true, fit: 'corner', ownOnPhone: !isDesktop, className: 'border border-white/30 shadow-lg' })}</div>
    </div>
  );
}

/** P1793: the line for the person who stays in a one-on-one: the other left or dropped. */
function StageNotice({ message }: { message: string }) {
  return (
    <p role="status" data-testid="call-screen-message" className="pointer-events-none absolute inset-x-0 top-[calc(4rem+var(--said-push,0px))] z-10 mx-auto w-fit max-w-[90%] rounded-lg bg-black/70 px-3 py-2 text-center text-sm text-white sm:max-w-sm">
      {message}
    </p>
  );
}

function RoomStage({ call, pinnedParticipantIds = [], isDesktop, listening, userId, listeningExtras, notice, authors, arrives }: {
  arrives: boolean;
  call: UseCall;
  pinnedParticipantIds?: string[];
  isDesktop: boolean;
  listening?: ListeningGameState;
  userId?: string | null;
  listeningExtras?: StageListeningExtras;
  notice?: string | null;
  authors?: Record<string, ChatAuthor>;
}) {
  useLanguage();
  const { tiles } = call;
  // Nobody of the pair is here any more (both left before the round closed): the plain stage.
  const inRound = tiles.some((t) => pinnedParticipantIds.includes(t.identity));
  // D87: a phone's pictures during a round carry less: "You", the check alone, the bars only when weak.
  const duringRound = !isDesktop && inRound;
  const tileOf: TileOf = (tile, options) => (
    <CallTileView key={tile.identity} tile={tile} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} listening={buildTileListeningProps(tile.identity, listening, userId, listeningExtras)} author={authors?.[tile.identity]} duringRound={duringRound} {...options} />
  );
  // Only a phone's large picture runs on under the top bar. Held sideways a round's sheet covers the call (D102), so the
  // pictures keep their size under it instead of making room for it (they would shrink to nothing).
  const clearsBar = isDesktop || inRound || tiles.length > 2;
  return (
    <div data-testid="call-stage-viewport" className={cn('relative h-full w-full overflow-hidden p-1.5 max-lg:pb-[calc(0.375rem+var(--sheet-over,0px)+var(--stage-edge,0px))] lg:p-2 max-lg:[@media(max-height:500px)]:!pb-[calc(0.375rem+var(--stage-edge,0px))]', clearsBar && cn(BELOW_TOP_BAR, '[--stage-edge:var(--edge-bottom,0px)]'), arrives && 'call-fade-in')}>
      {notice && <StageNotice message={notice} />}
      {inRound
        ? <PairAndStrip tiles={tiles} pairIds={pinnedParticipantIds} isDesktop={isDesktop} listening={listening} tileOf={tileOf} authors={authors} />
        : tiles.length === 2
          ? <Duo tiles={tiles} isDesktop={isDesktop} tileOf={tileOf} />
          : <GroupPages tiles={tiles} isDesktop={isDesktop} tileOf={tileOf} />}
    </div>
  );
}

export function CallStage(props: {
  model: ScreenModel;
  call: UseCall;
  preview: MediaStream | null;
  onOk: () => void;
  pinnedParticipantIds?: string[];
  isDesktopOverride?: boolean;
  listening?: ListeningGameState;
  userId?: string | null;
  listeningExtras?: StageListeningExtras;
  /** D50: the people's photos, colours and pledge state, for a camera that is off; initials without an entry. */
  authors?: Record<string, ChatAuthor>;
  /** P1777 D3: the actions under "You left" (mode `left`). */
  afterLeave?: ReactNode;
  /** P1809: a guest's offer under the end message (mode `ended`). */
  afterEnd?: ReactNode;
}) {
  useLanguage();
  const { model, call, preview, onOk } = props;
  const wide = useMediaQuery(DESKTOP_QUERY);
  const isDesktop = props.isDesktopOverride ?? wide;
  // P1918 D6: the stage fades in where the ringing or "Connecting…" screen turned into it, not on a call opened again.
  const [arrives, setArrives] = useState(false);
  if ((model.mode === 'ringing' || model.mode === 'connecting') && !arrives) setArrives(true);
  // P1776 (D4): a one-on-one call with the game on is the meeting room stage from the start; without it, today's layout.
  if (model.mode === 'direct' && !props.listening?.enabled) {
    // Always through SharedStage, so a share starting or stopping keeps the stage mounted (review round 7).
    return <SharedStage {...props} base={<DirectStage model={model} call={call} isDesktop={isDesktop} />} />;
  }
  if (roomStageShows(model.mode, Boolean(props.listening?.enabled))) {
    return <SharedStage {...props} base={<RoomStage {...props} isDesktop={isDesktop} notice={model.message} arrives={arrives} />} />;
  }
  // P1857 round 2, D38: while it rings, the caller's own camera fills the screen at full brightness, cropped to fill, as
  // WhatsApp does; the name and Calling…/Ringing… stay small in the top bar. Camera off: today's picture and name.
  const selfie = model.mode === 'ringing' ? preview : null;
  return (
    <div className="relative flex h-full w-full justify-center overflow-y-auto">
      {selfie && <div className="absolute inset-0" data-testid="call-ringing-self"><StreamVideo stream={selfie} /></div>}
      {/* my-auto, not items-center: in a low window the column scrolls from its top instead of being cut. */}
      <div className="relative my-auto flex w-full flex-col items-center gap-6 py-2">
        {!selfie && <Portrait model={model} arrives={arrives} onOk={onOk} />}
        {model.mode === 'ended' && (
          <Button data-testid="call-screen-ok" className="min-h-11 min-w-24" onClick={onOk}>{ROOM_CALL_COPY.dismiss}</Button>
        )}
        {model.mode === 'ended' && props.afterEnd}
        {model.mode === 'left' && props.afterLeave}
        {/* Also while ringing the next person: the page's own bar is under this screen. Draws nothing with nothing to upload. */}
        <RecordingUploadCard />
      </div>
    </div>
  );
}
