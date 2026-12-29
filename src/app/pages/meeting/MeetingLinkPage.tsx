/**
 * @file MeetingLinkPage.tsx
 * @description P1748: the page a meeting link opens (/m/:code; an 8-hex code is the older short event link). Signed out (P1809): the
 * door, where they register and come back here, or continue as a guest with a name (P1955). Signed in: a member goes straight into the meeting's call (founder UAT 2026-12-10: a meeting link opens
 * the meeting, like Meet, not the chat); anyone else can ask to join and waits until the
 * host lets them in. A guest (P1809 D11) stays on this page: their call lies over it, and it reads the meeting again once the
 * call screen closes. Every decision is the server's (circle_peek / circle_ask); this page only shows the answer.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { GuestWaitingScreen } from './GuestWaitingScreen';
import { GuestTile } from './GuestTile';
import { useDoorLink, useFirstDoorLook } from './use-door-host';
import { useGuestPreview, type GuestHandle } from './use-guest-preview';
import { MicQuestion } from './MicQuestion';
import { useMicQuestion, type MicQuestion as Question, type MicStep } from './use-mic-question';
import { analytics } from '@/lib/mixpanel';
import { whenVisible } from '@/lib/visible-poll';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';
import { SignedOutDoor } from './SignedOutDoor';
import { JoinScreen, JoinSkeleton, Shell } from './MeetingShell';
import { JoiningAs } from './JoiningAs';
import { DOOR_COPY } from './door-copy';
import { useGuestEntry, type GuestEntry } from './use-guest-entry';
import { Button } from '@/components/ui/button';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { askToJoin, cancelAsk, MEETING_CODE_RE, peekMeeting, type MeetingDoor, type MeetingHost, type MeetingPeek } from '@/app/data/meeting-service';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { rememberGuestCode } from '@/app/data/guest-scope';
import { useHoldGuestSession } from '@/app/data/guest-session-in-use';
import { ensureChatListed } from '@/app/pages/chat/ensure-chat-listed';
import { useRoomCall } from '@/app/contexts/call-context';
import { AFTER_LEAVE_COPY } from '@/app/components/calls/call-screen-model';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { DARK_ERROR, DARK_MUTED, DARK_PRIMARY } from './meeting-dark';
import { ShortMeetingRedirect } from '@/app/prototypes/events/components/ShortMeetingRedirect';

const POLL_MS = 4000;
const MEETING_ACTIONS = ['ask-to-join'] as const;

function HostAvatar({ host }: { host: MeetingHost | null }) {
  useLanguage();
  return (
    <GravatarAvatar
      name={host?.name ?? t`Host`}
      photoUrl={host?.avatarUrl ?? undefined}
      avatarColor={host?.avatarColor ?? undefined}
      isPledger={host?.hasPledged ?? false}
      size="xl"
    />
  );
}

/** The short event link (P-events): the first 8 hex digits of an event id. A meeting code is 22 characters, so the
 * two never collide on `/m/`. */
const EVENT_SHORT_CODE_RE = /^[0-9a-f]{8}$/i;

/** `/m/:code`: a meeting link, or the older short event link that has always lived on `/m/` and still must work. */
export function MeetingLinkPage() {
  const { code = '' } = useParams<{ code: string }>();
  if (EVENT_SHORT_CODE_RE.test(code)) return <ShortMeetingRedirect />;
  // Keyed by the code: another meeting's link is a fresh screen, so a camera or mic choice made while waiting for one meeting
  // never carries into the next (/finish round 3, Codex).
  return <MeetingLinkScreen key={code} code={code} />;
}

/** A member goes into the meeting: the chat's route first, then the call in the same tick (the call screen minimises on a route change
 *  made while it is open; same order as NewMeetingDialog). start() joins the running call or starts one, like Join call. */
function useApplyPeek(code: string, setPeek: (p: MeetingPeek) => void, guest: MutableRefObject<GuestHandle | null>, held: boolean) {
  const navigate = useNavigate();
  const call = useRoomCall();
  // The call context is a new object on every provider render; apply must not change with it (a changed apply re-runs the
  // first look, which would wipe the waiting screen).
  const callRef = useRef(call);
  callRef.current = call;
  const heldRef = useRef(held);
  heldRef.current = held;
  const chat = useContext(ChatContext);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  // A guest's call starts by itself only when this page saw them outside and then let in. Opened while already in (a reload, a second
  // tab), or after the call screen closed, it is their press (Rejoin): it opens the microphone, and may take the call from another tab.
  const outside = useRef(false);
  return useCallback(
    (p: MeetingPeek, signedInElsewhere = false) => {
      if (heldRef.current && p.state !== 'gone') rememberGuestCode(code);
      if (p.state !== 'member' || !p.conversationId) {
        outside.current = true;
        return setPeek(p);
      }
      if (heldRef.current) {
        setPeek(p);
        if (!outside.current) return;
        outside.current = false;
        void ensureChatListed(chatRef.current, p.conversationId); // no chat page opens to read it: the call screen needs its name and chat
      }
      // P1825: a guest who waited joins with their two choices, after the page has stopped its own tracks. The choices
      // survive the waiting screen going away (a Cancel racing the admit).
      const g = guest.current;
      const choices = g?.choices();
      g?.stopAll();
      guest.current = null;
      if (!heldRef.current) {
        navigate(chatPath(p.conversationId), { replace: true });
        // P1955: signed in from another tab while this one stood at "Check your email", and nothing was pressed here since: that tab
        // asked and has the call, and starting it here would take it over. The chat offers Join call.
        if (signedInElsewhere) return;
      }
      const c = callRef.current;
      // P1857 D84: refusing the microphone keeps nobody out, also someone let in before who opens the link again; the link
      // opening is no press in the page, so a browser that was never asked is not asked by it. Someone who waited has
      // the microphone off where the browser would ask (useMicQuestion): being let in is the host's press.
      const joined = c?.start(p.conversationId, choices ? { muted: !choices.micOn, camera: choices.camOn, micOptional: true, ...(!choices.micAllowed && { unpressed: true }) } : { micOptional: true, unpressed: true });
      joined?.catch(() => undefined); // Join call stays the retry
    },
    [code, navigate, setPeek, guest],
  );
}

/** The screens with the person's own tile: the door, "Ask to join", and waiting. */
function stepOf(door: boolean, peek: MeetingPeek | null): MicStep {
  if (door) return 'door';
  return peek?.state === 'can_ask' ? 'ask' : peek?.state === 'waiting' ? 'wait' : null;
}

/** A guest's login is in use on this page, also before the meeting answers and between two asks, unless the answer is no. */
const usesGuestSession = (held: boolean, valid: boolean, peek: MeetingPeek | null) => held && valid && !(peek && ['gone', 'declined', 'full'].includes(peek.state));

/** P1809: while the press runs the door stays, whatever the sign-in and profile reads are doing underneath it. */
function showsDoor(entry: GuestEntry, authReady: boolean, signedIn: boolean): boolean {
  return entry.busy || (authReady && !signedIn);
}

/** The link is dead, and no press is running that would say so itself. */
const doorGone = (atDoor: boolean, entry: GuestEntry, door: MeetingDoor | null) => atDoor && !entry.busy && door?.state === 'gone';

/** P1809 D11: the guest's call screen closed (after Leave, an ended call, a failed join): what the meeting says now. */
function useReadAfterCall(held: boolean, readAgain: () => void) {
  const open = useRoomCall()?.screenOpen === true;
  const was = useRef(open);
  useEffect(() => {
    const closed = was.current && !open;
    was.current = open;
    if (closed && held) readAgain();
  }, [open, held, readAgain]);
}

/** While waiting: look again every few seconds, only while the tab is visible. */
function useWaitingPoll(waiting: boolean, code: string, apply: (p: MeetingPeek) => void, action: { current: number }) {
  useEffect(() => {
    if (!waiting) return;
    let live = true; // two looks can overlap: one that answers after the wait is over is dropped
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const at = action.current;
      peekMeeting(code)
        .then((p) => live && at === action.current && apply(p)) // a read that started before a press never undoes it
        .catch(() => undefined);
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [waiting, code, apply, action]);
}

/** P1809 D11: a guest who is still let in, behind their call screen or after it closed. */
function StillInMeeting({ peek, host }: { peek: MeetingPeek; host: string }) {
  useLanguage();
  const call = useRoomCall();
  return (
    <Shell testId="meeting-link-member">
      <HostAvatar host={peek.host} />
      <h1 className="text-xl font-semibold">{DOOR_COPY.invited(host)}</h1>
      {/* Under the call screen this page is covered, and "You left the meeting" has its own Rejoin. */}
      {!call?.screenOpen && (
        <Button size="lg" className={`w-full ${DARK_PRIMARY}`} onClick={() => void call?.start(peek.conversationId ?? '', { micOptional: true }).catch(() => undefined)}>
          {AFTER_LEAVE_COPY.rejoin}
        </Button>
      )}
    </Shell>
  );
}

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <Shell testId="meeting-link-offline">
      <h1 className="text-2xl font-bold"><Trans>We couldn&apos;t reach the meeting</Trans></h1>
      <p className={DARK_MUTED}><Trans>Check your connection and try again.</Trans></p>
      <Button size="lg" className={`w-full ${DARK_PRIMARY}`} onClick={onRetry}>
        <Trans>Try again</Trans>
      </Button>
    </Shell>
  );
}

/** What the meeting says about this signed-in person, once it was read. */
function MeetingState({ peek, me, tile, question, busy, error, onAsk, onCancel }: {
  peek: MeetingPeek;
  /** "Joining as ..." */
  me: ReactNode;
  tile: ReactNode;
  question: Question;
  busy: boolean;
  error: ReactNode;
  onAsk: () => void;
  onCancel: () => void;
}) {
  useLanguage();
  const host = peek.host?.name?.trim() || t`Someone`;
  switch (peek.state) {
    // P1809 D11: a guest only (anyone else is on the chat page by now), seen once their call screen has closed.
    case 'member':
      return <StillInMeeting peek={peek} host={host} />;
    case 'can_ask':
      return (
        <JoinScreen testId="meeting-link-can-ask" title={DOOR_COPY.invited(host)} tile={tile}>
          {me}
          {question.open ? <MicQuestion question={question} action="ask-to-join" /> : (
            <Button size="lg" className={`w-full ${DARK_PRIMARY}`} onClick={onAsk} disabled={busy} {...{ [PRIMARY_ACTION_ATTR]: 'ask-to-join' }}>
              <Trans>Ask to join</Trans>
            </Button>
          )}
          {error}
        </JoinScreen>
      );
    case 'waiting':
      return (
        <JoinScreen testId="meeting-link-waiting" title={DOOR_COPY.invited(host)} tile={tile}>
          {me}
          <GuestWaitingScreen question={question.open ? <MicQuestion question={question} action="ask-to-join" /> : null} onCancel={onCancel} busy={busy} error={error} />
        </JoinScreen>
      );
    case 'declined':
      return (
        <Shell testId="meeting-link-declined">
          <HostAvatar host={peek.host} />
          <h1 className="text-xl font-semibold"><Trans>{host} didn&apos;t let you in</Trans></h1>
        </Shell>
      );
    case 'full':
      return (
        <Shell testId="meeting-link-full">
          <h1 className="text-xl font-semibold"><Trans>This meeting is full</Trans></h1>
        </Shell>
      );
    default:
      return <Gone />;
  }
}

function MeetingLinkScreen({ code }: { code: string }) {
  useLanguage();
  const { user, session, isLoading, sessionChecked } = useAuth();
  const [peek, setPeek] = useState<MeetingPeek | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const action = useRef(0); // bumped by every Ask and Cancel, so a late read never undoes a newer press
  const [reload, setReload] = useState(0);

  useEffect(() => {
    analytics.stopSessionRecording();
  }, []);

  const valid = MEETING_CODE_RE.test(code);
  const signedIn = Boolean(user);
  const authReady = sessionChecked && !isLoading;
  const returnTo = `/m/${code}`;

  const guest = useRef<GuestHandle | null>(null); // the tile's choices and its stop (P1825)
  const held = isHeldSession(session);
  const wasAtDoor = useRef(false); // this page showed the door: Google and the emailed link both come back on a new one
  const applyPeek = useApplyPeek(code, setPeek, guest, held);
  // A read or press answered after this screen went (another meeting's link, or the guest left) is ignored: it would
  // otherwise navigate back and start the old meeting (/finish round 4, Codex).
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const apply = useCallback((p: MeetingPeek) => {
    if (mounted.current) applyPeek(p, wasAtDoor.current && action.current === 0);
  }, [applyPeek]);
  // P1809: the door's press. After it the account exists even when the ask failed, so the page then reads the meeting.
  const readAgain = useCallback(() => setReload((n) => n + 1), []);
  useReadAfterCall(held, readAgain);
  const link = useDoorLink(code);
  const beforeAsk = useRef<() => Promise<boolean>>(async () => true);
  const entry = useGuestEntry({ code, apply, action, readLink: link.read, before: useCallback(() => beforeAsk.current(), []), onAccountReady: readAgain });
  useHoldGuestSession(usesGuestSession(held, valid, peek));
  const entryBusy = entry.busyRef;
  const entryHandled = entry.handledRef;
  // P1830: '/m/:code' is this page's route pattern in App.tsx (never the live path); active while "Ask to join" shows.
  usePrimaryActionWatch('meeting-link', '/m/:code', MEETING_ACTIONS, peek?.state === 'can_ask');

  // First look, once signed in.
  useEffect(() => {
    if (!valid || !signedIn || entryBusy.current) return; // the door's own press reads the meeting itself
    if (entryHandled.current) {
      entryHandled.current = false; // the press already answered; this run is only the sign-in change it caused
      return;
    }
    let live = true;
    const at = action.current;
    setFailed(false);
    setPeek(null); // another link's state never shows while this one is read (P1748 review round 14)
    const cancel = whenVisible(() => {
      peekMeeting(code)
        .then((p) => live && at === action.current && apply(p))
        .catch(() => live && setFailed(true));
    });
    return () => {
      live = false;
      cancel();
    };
  }, [code, valid, signedIn, apply, reload, entryBusy, entryHandled]);

  // While waiting: look again every few seconds, only while the tab is visible.
  useWaitingPoll(peek?.state === 'waiting', code, apply, action);

  const atDoor = valid && showsDoor(entry, authReady, signedIn);
  if (atDoor) wasAtDoor.current = true;
  const door = useFirstDoorLook(link, atDoor && !session);
  const gone = !valid || doorGone(atDoor, entry, door);
  const step = gone ? null : stepOf(atDoor, peek); // a dead link turns the camera and the microphone off
  const preview = useGuestPreview(guest, step !== null);
  const afterAnswer = useRef<(() => void) | null>(null);
  const { question, before, toggleMic } = useMicQuestion(preview, step, afterAnswer);
  beforeAsk.current = before;
  afterAnswer.current = null; // set below, only while "Ask to join" is the step
  const tile = <GuestTile preview={{ ...preview, toggleMic }} person={user ?? { name: entry.name }} />;

  if (gone) return <Gone />;

  if (atDoor) {
    // Read again on the press, as the guest's own press does: a dead link makes no account (the page then says so). Unread, they go on.
    const beforeLeave = () => link.read().then((d) => d.state !== 'gone' && mounted.current, () => mounted.current);
    return <SignedOutDoor entry={entry} held={held} door={door} tile={tile} question={question} returnTo={returnTo} beforeLeave={beforeLeave} />;
  }

  if (!authReady) return <JoinSkeleton />;

  if (failed && !peek) {
    return <Unreachable onRetry={readAgain} />;
  }

  if (!peek) return <JoinSkeleton />;

  const ask = async () => {
    if (!(await before()) || !mounted.current) return;
    action.current += 1;
    setBusy(true);
    setFailed(false);
    try {
      apply(await askToJoin(code));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  // P1955: the answer to the microphone question is the press that asks, as it is for a guest at the door.
  if (peek.state === 'can_ask') afterAnswer.current = () => void ask();

  const cancel = async () => {
    const mine = (action.current += 1);
    setBusy(true);
    setFailed(false);
    try {
      await cancelAsk(code);
      preview.stopAll(); // the tile stays, with the camera off
      setPeek((p) => (p ? { ...p, state: 'can_ask' } : p));
      // The host may have let you in, declined, or made a new link since the last poll: follow what is true now,
      // unless the person has pressed something since (P1748 review round 13).
      whenVisible(() => {
        if (!mounted.current || mine !== action.current) return;
        peekMeeting(code)
          .then((p) => mine === action.current && p.state !== 'waiting' && apply(p))
          .catch(() => undefined);
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const error = failed ? (
    <p className={`text-sm ${DARK_ERROR}`} role="alert" data-testid="meeting-link-error">
      <Trans>We couldn&apos;t reach the meeting. Please try again.</Trans>
    </p>
  ) : null;

  return <MeetingState peek={peek} me={<JoiningAs name={user?.name ?? ''} guest={held} />} tile={tile} question={question} busy={busy} error={error} onAsk={ask} onCancel={cancel} />;
}

function Gone() {
  return (
    <Shell testId="meeting-link-gone">
      <h1 className="text-xl font-semibold"><Trans>This meeting link no longer works</Trans></h1>
    </Shell>
  );
}
