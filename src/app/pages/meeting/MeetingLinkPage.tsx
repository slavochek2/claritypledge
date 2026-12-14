/**
 * @file MeetingLinkPage.tsx
 * @description P1748: the page a meeting link opens (/m/:code; an 8-hex code is the older short event link). Signed out (P1809): the
 * door, "Continue as guest" with a name and the terms, or sign in first and come back here. Signed in: a member goes straight into the meeting's call (founder UAT 2026-12-10: a meeting link opens
 * the meeting, like Meet, not the chat); anyone else can ask to join and waits until the
 * host lets them in. Every decision is the server's (circle_peek / circle_ask); this page only shows the answer.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { GuestWaitingScreen } from './GuestWaitingScreen';
import type { GuestHandle } from './use-guest-preview';
import { analytics } from '@/lib/mixpanel';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';
import { DoorBack, DoorChoice, DoorName } from './GuestDoor';
import { useGuestEntry } from './use-guest-entry';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { askToJoin, cancelAsk, MEETING_CODE_RE, peekMeeting, type MeetingHost, type MeetingPeek } from '@/app/data/meeting-service';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useRoomCall } from '@/app/contexts/call-context';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { ShortMeetingRedirect } from '@/app/prototypes/events/components/ShortMeetingRedirect';

const POLL_MS = 4000;
const MEETING_ACTIONS = ['ask-to-join'] as const;

function Shell({ children, testId, back }: { children: ReactNode; testId: string; back?: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-sm px-4 py-4">
      {back ?? <FocusHeader fallback="/chats" />}
      <section className="flex min-h-[50vh] flex-col items-center justify-center gap-5 text-center" data-testid={testId}>
        {children}
      </section>
    </div>
  );
}

function HostAvatar({ host }: { host: MeetingHost | null }) {
  return (
    <GravatarAvatar
      name={host?.name ?? 'Host'}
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
function useApplyPeek(setPeek: (p: MeetingPeek) => void, guest: MutableRefObject<GuestHandle | null>) {
  const navigate = useNavigate();
  const call = useRoomCall();
  // The call context is a new object on every provider render; apply must not change with it (a changed apply re-runs the
  // first look, which would wipe the waiting screen).
  const callRef = useRef(call);
  callRef.current = call;
  return useCallback(
    (p: MeetingPeek) => {
      if (p.state !== 'member' || !p.conversationId) return setPeek(p);
      // P1825: a guest who waited joins with their two choices, after the page has stopped its own tracks. The choices
      // survive the waiting screen going away (a Cancel racing the admit).
      const g = guest.current;
      const choices = g?.choices();
      g?.stopAll();
      guest.current = null;
      navigate(chatPath(p.conversationId), { replace: true });
      const c = callRef.current;
      const joined = choices ? c?.start(p.conversationId, { muted: !choices.micOn, camera: choices.camOn }) : c?.start(p.conversationId);
      joined?.catch(() => undefined); // Join call stays the retry
    },
    [navigate, setPeek, guest],
  );
}

type GuestEntry = ReturnType<typeof useGuestEntry>;

/** P1809: while the press runs the door stays, whatever the sign-in and profile reads are doing underneath it. */
function showsDoor(entry: GuestEntry, authReady: boolean, signedIn: boolean): boolean {
  return entry.busy || (authReady && !signedIn);
}

/** The door (P1809 D7). A held account with no profile yet (back before pressing "Ask to join") goes straight to the name. */
function SignedOutDoor({ entry, held, onGo }: { entry: GuestEntry; held: boolean; onGo: (to: 'login' | 'signup') => void }) {
  const [step, setStep] = useState<'choice' | 'name'>('choice');
  const naming = entry.busy || held || step === 'name';
  const canGoBack = naming && !entry.busy && !held;
  return (
    <Shell testId="meeting-link-signed-out" back={canGoBack ? <DoorBack onBack={() => setStep('choice')} /> : undefined}>
      {naming ? <DoorName entry={entry} /> : <DoorChoice onGuest={() => setStep('name')} onGo={onGo} />}
    </Shell>
  );
}

/** While waiting: look again every few seconds, only while the tab is visible. */
function useWaitingPoll(waiting: boolean, code: string, apply: (p: MeetingPeek) => void, action: { current: number }) {
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const at = action.current;
      peekMeeting(code)
        .then((p) => at === action.current && apply(p)) // a read that started before a press never undoes it
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [waiting, code, apply, action]);
}

function MeetingLinkScreen({ code }: { code: string }) {
  const navigate = useNavigate();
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
  const redirect = encodeURIComponent(`/m/${code}`);

  const guest = useRef<GuestHandle | null>(null); // the waiting screen's choices and its stop (P1825)
  const applyPeek = useApplyPeek(setPeek, guest);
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
    if (mounted.current) applyPeek(p);
  }, [applyPeek]);
  // P1809: the door's press. After it the account exists even when the ask failed, so the page then reads the meeting.
  const readAgain = useCallback(() => setReload((n) => n + 1), []);
  const entry = useGuestEntry({ code, apply, action, onAccountReady: readAgain });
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
    peekMeeting(code)
      .then((p) => live && at === action.current && apply(p))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [code, valid, signedIn, apply, reload, entryBusy, entryHandled]);

  // While waiting: look again every few seconds, only while the tab is visible.
  useWaitingPoll(peek?.state === 'waiting', code, apply, action);

  if (!valid) return <Gone />;

  if (showsDoor(entry, authReady, signedIn)) {
    return <SignedOutDoor entry={entry} held={isHeldSession(session)} onGo={(to) => navigate(`/${to}?redirect=${redirect}`)} />;
  }

  if (!authReady) return <LoadingSkeleton />;

  if (failed && !peek) {
    return (
      <Shell testId="meeting-link-offline">
        <h1 className="text-2xl font-bold text-foreground">We couldn&apos;t reach the meeting</h1>
        <p className="text-muted-foreground">Check your connection and try again.</p>
        <Button size="lg" className="w-full" onClick={() => setReload((n) => n + 1)}>
          Try again
        </Button>
      </Shell>
    );
  }

  if (!peek) return <LoadingSkeleton />;

  const host = peek.host?.name?.trim() || 'Someone';

  const ask = async () => {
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

  const cancel = async () => {
    const mine = (action.current += 1);
    setBusy(true);
    setFailed(false);
    try {
      await cancelAsk(code);
      setPeek((p) => (p ? { ...p, state: 'can_ask' } : p));
      // The host may have let you in, declined, or made a new link since the last poll: follow what is true now,
      // unless the person has pressed something since (P1748 review round 13).
      peekMeeting(code)
        .then((p) => mine === action.current && p.state !== 'waiting' && apply(p))
        .catch(() => undefined);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const error = failed ? (
    <p className="text-sm text-red-600" role="alert" data-testid="meeting-link-error">
      We couldn&apos;t reach the meeting. Please try again.
    </p>
  ) : null;

  switch (peek.state) {
    case 'can_ask':
      return (
        <Shell testId="meeting-link-can-ask">
          <HostAvatar host={peek.host} />
          <h1 className="text-xl font-semibold text-foreground">{host} invited you to a meeting</h1>
          <Button size="lg" className="w-full" onClick={ask} disabled={busy} {...{ [PRIMARY_ACTION_ATTR]: 'ask-to-join' }}>
            Ask to join
          </Button>
          {error}
        </Shell>
      );
    case 'waiting':
      return (
        <Shell testId="meeting-link-waiting">
          <GuestWaitingScreen handle={guest} onCancel={cancel} busy={busy} error={error} />
        </Shell>
      );
    case 'declined':
      return (
        <Shell testId="meeting-link-declined">
          <HostAvatar host={peek.host} />
          <h1 className="text-xl font-semibold text-foreground">{host} didn&apos;t let you in</h1>
        </Shell>
      );
    case 'full':
      return (
        <Shell testId="meeting-link-full">
          <h1 className="text-xl font-semibold text-foreground">This meeting is full</h1>
        </Shell>
      );
    default:
      return <Gone />;
  }
}

function Gone() {
  return (
    <Shell testId="meeting-link-gone">
      <h1 className="text-xl font-semibold text-foreground">This meeting link no longer works</h1>
    </Shell>
  );
}

function LoadingSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-sm flex-col items-center gap-4 px-4 py-16" data-testid="meeting-link-loading" aria-busy="true">
      <Skeleton className="h-16 w-16 rounded-full" />
      <Skeleton className="h-6 w-56" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}
