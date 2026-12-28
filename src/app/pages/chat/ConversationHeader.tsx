/**
 * @file ConversationHeader.tsx
 * @description P1512: the top of a conversation. What it shows and links to depends on the kind:
 * a 1:1 names the person (link to their live profile) and marks a Clarity Partner; a group names
 * the organisation + General (link to the live group page); an event names itself with its date
 * (link to the live event page); the mirror always says whose mirror it is, also on a phone.
 */
import { uiLocale } from '@/i18n/format';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { takeInviteOffer } from './group/invite-offer';
import { GroupTitle } from './group/GroupTitle';
import { MeetingMenuDialogs, MeetingMenuItems, type MeetingDialogKind } from './meeting/MeetingHeaderMenu';
import { Link } from 'react-router-dom';
import { ArrowLeft, Ban, CircleDot, ExternalLink, Flag, MoreHorizontal, Pin, UserRound } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ChatSummary } from '@/app/data/chat-service';
import type { RoundThread } from '@/app/data/chat-round-threads';
import { cn } from '@/lib/utils';
import { ChannelMark, FOCUS_RING, HOVER, MirrorMark, MirrorTitle, PersonMark } from './chat-kit';
import { mirrorLabel } from './chat-view-model';
import { ArchiveMenuItem } from './ArchiveMenuItem';
import { ChatMuteAlertsItem } from './MuteAlertsMenuItem';
import { MyRoundsMenuSection } from './MyRoundsMenu';
import { EventRoomLink } from './EventRoomLink';
import { MirrorMenuItems } from './MirrorMenuItems';
import { RequestCallMenuItem } from './call/RequestCallMenuItem';
import type { CallRequestState } from '@/app/data/chat-call-requests';
import { viewerTime } from '@/lib/viewer-time';
import { TranscribeHeaderButton } from './ChatTranscribe';
import { profilePath } from '@/lib/profile-path';
import { REPORT_MENU_LABEL } from '@/app/content/report-copy';

export interface HeaderActions {
  onBack: () => void;
  onArchive: () => void;
  onMarkUnread: () => void;
  onBlock: () => void;
  /** P1763: opens the Report form for the other person (a direct chat). */
  onReport?: () => void;
  onUnblock: () => void;
  onRename: () => void;
  /** P1946: opens the box that asks the other person to call; `state` is what the menu already read, if it did. */
  onRequestCall?: (state: CallRequestState | null) => void;
  /** P1946: scrolls to a message of this chat. */
  onJumpTo?: (messageId: string) => void;
  /** P1520: the mirror's name opens its info panel (face, name, Rename, New portrait). */
  onMirrorInfo?: () => void;
}

const NAME = 'block truncate text-[15px] font-semibold leading-tight text-foreground sm:text-base sm:leading-normal';
/** The mirror's name keeps its role as its own segment, so it is one line and the title truncates. */
const NAME_ONE_LINE = 'block min-w-0 text-[15px] font-semibold leading-tight text-foreground sm:text-base sm:leading-normal';
const SUB = 'block truncate text-xs text-muted-foreground';
const TITLE_BOX = 'inline-flex max-w-full min-h-11 min-w-0 items-center gap-2.5 rounded-lg';

function eventWhen(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString(uiLocale(), { weekday: 'short', month: 'short', day: 'numeric' })} · ${viewerTime(d)}`;
}

/** P1748: the meeting chat's menu items; nothing for any other kind. */
function CircleMenuItems({ chat, onOpen }: { chat: ChatSummary; onOpen: (kind: MeetingDialogKind) => void }) {
  return chat.kind === 'circle' ? <MeetingMenuItems conversationId={chat.conversationId} onOpen={onOpen} /> : null;
}

/** P1748: the dialogs the meeting menu items open; nothing for any other kind. */
function CircleMenuDialogs({ chat, open, onClose, returnFocusRef }: { chat: ChatSummary; open: MeetingDialogKind | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> }) {
  // Keyed: browser Back to another group starts the dialog over, so it never shows or acts on the last group's data.
  return chat.kind === 'circle' ? <MeetingMenuDialogs key={chat.conversationId} conversationId={chat.conversationId} title={chat.title} open={open} onClose={onClose} returnFocusRef={returnFocusRef} /> : null;
}

function Title({ chat, onMirrorInfo, onMembers, groupTitleRef }: { chat: ChatSummary; onMirrorInfo?: () => void; onMembers: () => void; groupTitleRef: RefObject<HTMLButtonElement | null> }) {
  useLanguage();
  switch (chat.kind) {
    case 'dm': {
      const other = chat.other;
      const body = (
        <>
          <PersonMark person={other ?? { name: t`Deleted user`, deleted: true }} size="sm" className="hidden sm:inline-flex" />
          <span className="min-w-0">
            <h1 className={NAME}>{other?.name ?? t`Deleted user`}</h1>
            {chat.isPartner && <span className={SUB}><Trans>Clarity Partner</Trans></span>}
          </span>
        </>
      );
      return other?.slug ? (
        <Link to={profilePath(other.slug)} className={cn(TITLE_BOX, FOCUS_RING)}>
          {body}
        </Link>
      ) : (
        <div className={TITLE_BOX}>{body}</div>
      );
    }
    case 'group': {
      const body = (
        <>
          <ChannelMark kind="group" size="sm" className="hidden sm:flex" />
          <span className="min-w-0">
            <h1 className={NAME}>{chat.org?.name ?? t`Group`}</h1>
            <span className={SUB}><Trans>General</Trans></span>
          </span>
        </>
      );
      return chat.org ? (
        <Link to={`/groups/${chat.org.slug}`} className={cn(TITLE_BOX, FOCUS_RING)}>
          {body}
        </Link>
      ) : (
        <div className={TITLE_BOX}>{body}</div>
      );
    }
    case 'event': {
      const body = (
        <>
          <ChannelMark kind="event" size="sm" className="hidden sm:flex" />
          <span className="min-w-0">
            <h1 className={NAME}>{chat.event?.title ?? t`Event`}</h1>
            {chat.event && <span className={SUB}>{eventWhen(chat.event.datetime)}</span>}
          </span>
        </>
      );
      return chat.event ? (
        <Link to={`/events/${chat.event.slug}`} className={cn(TITLE_BOX, FOCUS_RING)}>
          {body}
        </Link>
      ) : (
        <div className={TITLE_BOX}>{body}</div>
      );
    }
    case 'circle':
      // Keyed: another group never shows this one's member count.
      return <GroupTitle key={chat.conversationId} conversationId={chat.conversationId} title={chat.title} onOpen={onMembers} buttonRef={groupTitleRef} />;
    case 'mirror': {
      const body = (
        <>
          <MirrorMark size="sm" className="hidden sm:inline-flex" />
          {/* The role is part of the name and is never the part that gets cut. */}
          {/* Two segments for layout; one name for everything that reads it. */}
          <h1 className={NAME_ONE_LINE} aria-label={mirrorLabel(chat)}>
            <MirrorTitle chat={chat} />
          </h1>
        </>
      );
      return onMirrorInfo ? (
        <button type="button" onClick={onMirrorInfo} aria-label={t`About ${mirrorLabel(chat)}`} data-testid="mirror-info-open" className={cn(TITLE_BOX, 'w-full text-left', HOVER, FOCUS_RING)}>
          {body}
        </button>
      ) : (
        <div className={TITLE_BOX}>{body}</div>
      );
    }
  }
}

interface HeaderProps {
  chat: ChatSummary;
  blocked: boolean;
  actions: HeaderActions;
  /** Reached from another place (Clarify, a link to an original): the arrow shows at every width. */
  cameFromElsewhere?: boolean;
  /** P1592: an event channel's round threads the viewer was seated in, listed in the menu under "My rounds". */
  rounds?: RoundThread[];
  onOpenRound?: (rootMessageId: string) => void;
  /** P1604: opens the transcribe action for this chat (a tap starts at once). */
  onTranscribe?: () => void;
  /** A start is in flight: the item shows it (disabled, aria-busy). */
  transcribeBusy?: boolean;
  /** P1631: how many live point cards this chat holds (null: not known yet), and the opener of their panel. The item shows only for a count above 0. */
  pointsCount?: number | null;
  onOpenPoints?: () => void;
  /** P1711: the call button, drawn just before the event room link. */
  callControl?: ReactNode;
}

/** Which meeting dialog is open. P1952: Members opened from the title gives focus back to it; from the menu it does not. */
function useMeetingDialog() {
  const [meetingDialog, setMeetingDialog] = useState<MeetingDialogKind | null>(null);
  const [fromTitle, setFromTitle] = useState(false);
  const groupTitleRef = useRef<HTMLButtonElement>(null);
  const openFromMenu = (kind: MeetingDialogKind) => {
    setFromTitle(false);
    setMeetingDialog(kind);
  };
  const openFromTitle = () => {
    setFromTitle(true);
    setMeetingDialog('members');
  };
  return { meetingDialog, setMeetingDialog, openFromMenu, openFromTitle, groupTitleRef, returnFocusRef: fromTitle ? groupTitleRef : undefined };
}

export function ConversationHeader({ chat, blocked, actions, cameFromElsewhere = false, rounds, onOpenRound, onTranscribe, transcribeBusy, pointsCount, onOpenPoints, callControl }: HeaderProps) {
  useLanguage();
  const other = chat.other;
  const canBlock = chat.kind === 'dm' && !!other?.id;
  const { meetingDialog, setMeetingDialog, openFromMenu, openFromTitle, groupTitleRef, returnFocusRef } = useMeetingDialog();
  const { conversationId, kind } = chat;
  // P1837: right after New group's Create, the invite sheet opens once (link + QR, dismissible).
  useEffect(() => {
    if (kind === 'circle' && takeInviteOffer(conversationId)) setMeetingDialog('link');
  }, [conversationId, kind, setMeetingDialog]);
  return (
    <header className="relative z-10 flex min-h-14 shrink-0 items-center gap-1 border-b bg-background px-2 lg:px-4">
      <button
        type="button"
        aria-label={cameFromElsewhere ? t`Back` : t`Back to chats`}
        onClick={actions.onBack}
        className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full', !cameFromElsewhere && 'lg:hidden', HOVER, FOCUS_RING)}
      >
        <ArrowLeft className="h-5 w-5" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">
        <Title chat={chat} onMirrorInfo={actions.onMirrorInfo} onMembers={openFromTitle} groupTitleRef={groupTitleRef} />
      </div>{callControl}<TranscribeHeaderButton onTranscribe={onTranscribe} busy={transcribeBusy} /><EventRoomLink chat={chat} iconOnPhone />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={t`More`} className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground', HOVER, FOCUS_RING)}>
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <MyRoundsMenuSection threads={rounds} onOpen={onOpenRound} />
          {chat.kind !== 'mirror' && !!pointsCount && onOpenPoints && (
            <DropdownMenuItem className="min-h-10" onSelect={onOpenPoints} data-testid="points-in-chat-item">
              <Pin className="mr-2 h-4 w-4" aria-hidden="true" />
              <Trans>Points in this chat ({pointsCount})</Trans>
            </DropdownMenuItem>
          )}
          {chat.kind === 'dm' && other?.slug && (
            <DropdownMenuItem asChild className="min-h-10">
              <Link to={profilePath(other.slug)}>
                <UserRound className="mr-2 h-4 w-4" aria-hidden="true" />
                <Trans>View profile</Trans>
              </Link>
            </DropdownMenuItem>
          )}
          <RequestCallMenuItem chat={chat} onRequest={actions.onRequestCall} onJumpTo={actions.onJumpTo} />
          {chat.kind === 'group' && chat.org && (
            <DropdownMenuItem asChild className="min-h-10">
              <Link to={`/groups/${chat.org.slug}`}>
                <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                <Trans>Group page</Trans>
              </Link>
            </DropdownMenuItem>
          )}
          {chat.kind === 'event' && chat.event && (
            <DropdownMenuItem asChild className="min-h-10">
              <Link to={`/events/${chat.event.slug}`}>
                <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                <Trans>Event page</Trans>
              </Link>
            </DropdownMenuItem>
          )}
          <CircleMenuItems chat={chat} onOpen={openFromMenu} />
          {chat.kind === 'mirror' && <MirrorMenuItems chat={chat} actions={actions} />}
          <ArchiveMenuItem chat={chat} onSelect={actions.onArchive} />
          <ChatMuteAlertsItem chat={chat} />
          <DropdownMenuItem className="min-h-10" onSelect={actions.onMarkUnread}>
            <CircleDot className="mr-2 h-4 w-4" aria-hidden="true" />
            <Trans>Mark as unread</Trans>
          </DropdownMenuItem>
          {canBlock && (
            <>
              <DropdownMenuSeparator />
              {actions.onReport && (
                <DropdownMenuItem className="min-h-10" onSelect={actions.onReport}>
                  <Flag className="mr-2 h-4 w-4" aria-hidden="true" />
                  {REPORT_MENU_LABEL}
                </DropdownMenuItem>
              )}
              {blocked ? (
                <DropdownMenuItem className="min-h-10" onSelect={actions.onUnblock}>
                  <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                  <Trans>Unblock</Trans>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem className="min-h-10 text-red-700 focus:text-red-700" onSelect={actions.onBlock}>
                  <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
                  <Trans>Block</Trans>
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <CircleMenuDialogs chat={chat} open={meetingDialog} onClose={() => setMeetingDialog(null)} returnFocusRef={returnFocusRef} />
    </header>
  );
}
