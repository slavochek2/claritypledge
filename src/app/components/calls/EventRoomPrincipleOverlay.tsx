/**
 * @file EventRoomPrincipleOverlay.tsx
 * @description P1725 (2026-12-02 redesign): in-place Clarity Meeting Principle overlay inside
 * CallScreen (no route change, keeping LiveKit audio/video live underneath).
 * Reuses EventRoomMeet's exact CertificateFrame + CertificateOathBody + Opt in / Opt out
 * buttons + Opted in / Opted out / Undecided roster, omitting the 0-10 principle rating step.
 * UAT round 2: the way back is the call strip (as a minimised call); no status label in a header.
 * UAT round 3: that strip is the call bar's own (timer, Mute, Leave), reused, not a copy.
 */
import { shownError } from '@/i18n/shown-error';
import { TranslatedNote } from '@/i18n/translated-note';
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { CertificateFrame, CertificateOathBody } from '@/app/components/agreements/certificate-frame';
import { PRIMARY_BUTTON_CLASS } from '@/app/components/agreements/meeting-principle-view';
import { sectionsForLevel, type MeetingTermsLevel } from '@/app/content/meeting-terms';
import { PersonRow } from '@/app/components/shared/PersonRow';
import { tryRoomRoster } from '@/app/data/event-room-service';
import { CHAT_OPTINS_PAGE, getChatOptinsPage, type ChatOptinMember } from '@/app/data/call-listening-chat';
import type { EventRoomMember } from '@/app/types';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CallReturnBar, CallStrip } from './CallBar';
import { useFocusTrap } from './use-focus-trap';

const PRINCIPLE_LEVEL: MeetingTermsLevel = 3;
let PRINCIPLE_TITLE = follow(() => t`Clarity Meeting Principle`, (words) => { PRINCIPLE_TITLE = words; });

interface Props {
  open: boolean;
  eventId: string | null;
  /** P1776: a one-on-one or group chat; its members and their answers, 50 at a time. */
  chatConversationId?: string | null;
  selfOptedIn: boolean;
  optedInIds?: ReadonlySet<string>;
  rosterLoaded?: boolean;
  incomingRequestFrom?: string | null;
  /** The call's name for the strip that returns to it (as the minimised call bar). */
  callName?: string;
  onClose: () => void;
  onSelectChoice: (optedIn: boolean) => Promise<boolean>;
  onJumpToRequest?: () => void;
  /** P1857 D23: the Opt in button's word when the page was opened by accepting a request. */
  optInLabel?: string;
}

function RosterSection({ title, testId, members }: { title: string; testId: string; members: EventRoomMember[] }) {
  if (members.length === 0) return null;
  return (
    <div data-testid={testId} className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title} ({members.length})
      </h3>
      <ul className="space-y-1.5">
        {members.map((m) => (
          <li key={m.id}>
            <PersonRow
              profileId={m.profileId ?? m.id}
              slug={m.profileSlug ?? ''}
              name={m.displayName}
              avatarUrl={m.profileAvatarUrl ?? undefined}
              avatarColor={m.profileAvatarColor ?? '#3b82f6'}
              isPledger={m.profileHasPledged}
              earCount={m.profileEarCount}
              linkToProfile={false}
              size="sm"
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A chat member shown as the event roster's row. */
function chatMemberRow(conversationId: string, m: ChatOptinMember): EventRoomMember {
  return {
    id: m.userId, eventId: conversationId, profileId: m.userId, displayName: m.name, optedIn: m.optedIn,
    readinessValue: null, comprehensionRating: null, joinedAt: '', profileSlug: m.slug,
    profileAvatarColor: m.avatarColor, profileAvatarUrl: m.avatarUrl, profileHasPledged: m.hasPledged, profileEarCount: m.earsCount,
  } as EventRoomMember;
}

async function tryChatPage(conversationId: string, after: string | null): Promise<EventRoomMember[] | null> {
  try {
    return (await getChatOptinsPage(conversationId, after)).map((m) => chatMemberRow(conversationId, m));
  } catch {
    return null;
  }
}

function fetchFirstRosterPage(eventId: string | null, chatConversationId: string | null): Promise<EventRoomMember[] | null> {
  return eventId ? tryRoomRoster(eventId) : tryChatPage(chatConversationId as string, null);
}

/** P1776: a large group's members load 50 at a time; a full page means there may be more. */
function MoreMembers({ conversationId, roster, setRoster }: {
  conversationId: string;
  roster: EventRoomMember[];
  setRoster: React.Dispatch<React.SetStateAction<EventRoomMember[]>>;
}) {
  useLanguage();
  const [lastPageFull, setLastPageFull] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const hasMore = lastPageFull ?? roster.length === CHAT_OPTINS_PAGE;
  if (!hasMore) return null;
  const loadMore = async () => {
    const last = roster[roster.length - 1];
    if (!last) return;
    setBusy(true);
    setFailed(false);
    const page = await tryChatPage(conversationId, last.id);
    setFailed(!page);
    if (page) {
      setRoster((prev) => [...prev, ...page.filter((m) => !prev.some((p) => p.id === m.id))]);
      setLastPageFull(page.length === CHAT_OPTINS_PAGE);
    }
    setBusy(false);
  };
  return (
    <div className="space-y-1">
      {failed && <p role="status" data-testid="principle-roster-more-error" className="text-sm text-muted-foreground"><Trans>Could not load more people.</Trans></p>}
      <Button type="button" variant="outline" size="sm" data-testid="principle-roster-more" disabled={busy} aria-busy={busy || undefined} onClick={() => void loadMore()}>
        {failed ? t`Try again` : t`Show more`}
      </Button>
    </div>
  );
}

function OverlayBody({
  eventId,
  chatConversationId = null,
  selfOptedIn,
  optedInIds,
  rosterLoaded = false,
  incomingRequestFrom,
  callName,
  onClose,
  onSelectChoice,
  onJumpToRequest,
  optInLabel = t`Opt in`,
}: Omit<Props, 'open'>) {
  useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useFocusTrap(containerRef, returnTo);

  const [roster, setRoster] = useState<EventRoomMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [rosterError, setRosterError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deferredHiddenRef = useRef(false);
  // Review (Codex): a save that finishes after this overlay was dismissed must not close or toast over a reopened one.
  const mountedRef = useRef(true);
  // Set again on mount: in development React mounts twice, and the first unmount would leave the screen open for good.
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  const loadRoster = useCallback(async (showSpinner = false) => {
    if (!eventId && !chatConversationId) {
      setRoster([]);
      setLoading(false);
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      deferredHiddenRef.current = true;
      return;
    }
    deferredHiddenRef.current = false;
    if (showSpinner) setLoading(true);
    setRosterError(false);
    const list = await fetchFirstRosterPage(eventId, chatConversationId);
    if (list === null) {
      setRosterError(true);
    } else {
      setRoster(list);
    }
    setLoading(false);
  }, [eventId, chatConversationId]);

  useEffect(() => {
    void loadRoster();
    const onVis = () => {
      if (document.visibilityState !== 'hidden' && deferredHiddenRef.current) void loadRoster();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
    return () => { if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis); };
  }, [loadRoster]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleChoose = async (optedIn: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const ok = await onSelectChoice(optedIn);
      if (!mountedRef.current) return;
      if (!ok) {
        setError(t`Could not save your choice. Please try again.`);
        return;
      }
      // P1772 (founder, 2026-12-04): a choice made, in or out, returns you to the call with a toast saying what happened.
      // A failed save stays here with its error.
      // Opting out is a neutral status, not a green success (review).
      if (optedIn) toast.success(LISTENING_GAME_UI.optedInToast);
      else toast(LISTENING_GAME_UI.optedOutToast);
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      setError(shownError(err, t`Could not save your choice. Please try again.`));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  // Zero-REST live projection: only apply once rosterLoaded is true so an uninitialized set never fabricates opt-out.
  const projectedRoster = optedInIds && rosterLoaded
    ? roster.map((m) => {
        if (!m.profileId) return m;
        if (optedInIds.has(m.profileId) && m.optedIn !== true) return { ...m, optedIn: true };
        if (!optedInIds.has(m.profileId) && m.optedIn === true) return { ...m, optedIn: false };
        return m;
      })
    : roster;
  const inMembers = projectedRoster.filter((m) => m.optedIn === true);
  const outMembers = projectedRoster.filter((m) => m.optedIn === false);
  const undecidedMembers = projectedRoster.filter((m) => m.optedIn === null);
  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={PRINCIPLE_TITLE}
      data-testid="in-call-principle-overlay"
      className="fixed inset-0 z-[60] flex flex-col bg-background text-foreground outline-none"
    >
      {/* UAT round 2: back to the call through the same strip as a minimised call. */}
      <CallStrip onReturn={onClose} fallback={<CallReturnBar testId="principle-back-to-call" name={callName} onReturn={onClose} />} />

      {incomingRequestFrom && onJumpToRequest && (
        <button
          type="button"
          data-testid="principle-incoming-request-banner"
          onClick={onJumpToRequest}
          className="flex min-h-11 w-full items-center gap-1.5 border-b bg-blue-50 px-4 py-2 text-left text-sm font-medium text-blue-950 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
        >
          <Bell className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
          <span className="truncate">{LISTENING_GAME_UI.requestPrompt(incomingRequestFrom)}</span>
        </button>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="space-y-4">
            <CertificateFrame
              ariaLabel={PRINCIPLE_TITLE}
              title={PRINCIPLE_TITLE}
              kicker={eventId ? t`Event agreement` : t`Call agreement`}
              epigraph={t`We all crave being understood. Let's commit to listen.`}
            >
              <CertificateOathBody sections={sectionsForLevel(PRINCIPLE_LEVEL)} />
            </CertificateFrame>
          </div>

          <aside
            data-testid="in-call-principle-roster"
            className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm"
          >
            <h2 className="text-sm font-semibold text-foreground"><Trans>Who opted in</Trans></h2>
            {loading ? (
              <div className="space-y-2"><Skeleton className="h-5 w-32" /><Skeleton className="h-5 w-24" /></div>
            ) : rosterError && projectedRoster.length === 0 ? (
              <div className="space-y-2" data-testid="principle-roster-error">
                <p className="text-sm text-muted-foreground"><Trans>Could not load who opted in.</Trans></p>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadRoster(true)}>
                  <Trans>Try again</Trans>
                </Button>
              </div>
            ) : projectedRoster.length === 0 ? (
              <p className="text-sm text-muted-foreground"><Trans>No answers recorded yet.</Trans></p>
            ) : (
              <>
                <RosterSection title={t`Opted in`} testId="principle-roster-in" members={inMembers} />
                <RosterSection title={t`Opted out`} testId="principle-roster-out" members={outMembers} />
                <RosterSection title={t`Undecided`} testId="principle-roster-undecided" members={undecidedMembers} />
                {chatConversationId && <MoreMembers conversationId={chatConversationId} roster={roster} setRoster={setRoster} />}
              </>
            )}
          </aside>
        </div>
      </div>

      <footer className="shrink-0 border-t bg-background/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-xl space-y-2">
          {error && (
            <p role="alert" data-testid="principle-overlay-error" className="text-center text-xs font-medium text-destructive">
              {error}
            </p>
          )}
          <div className="flex w-full gap-2">
            <Button
              type="button"
              data-testid="principle-opt-in-yes"
              onClick={() => void handleChoose(true)}
              disabled={saving}
              size="lg"
              className={cn(PRIMARY_BUTTON_CLASS, 'min-h-12 flex-1')}
            >
              {saving && !selfOptedIn ? t`Saving…` : selfOptedIn ? t`Opted in ✓` : optInLabel}
            </Button>
            <Button
              type="button"
              variant="outline"
              data-testid="principle-opt-in-no"
              onClick={() => void handleChoose(false)}
              disabled={saving}
              size="lg"
              className="min-h-12 flex-1"
            >
              {saving && selfOptedIn ? t`Saving…` : t`Opt out`}
            </Button>
          </div>
          <TranslatedNote />
        </div>
      </footer>
    </div>
  );
}

export function EventRoomPrincipleOverlay(props: Props) {
  if (!props.open) return null;
  const body = <OverlayBody {...props} />;
  return typeof document !== 'undefined' ? createPortal(body, document.body) : body;
}
