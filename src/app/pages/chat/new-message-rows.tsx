/**
 * @file new-message-rows.tsx
 * @description P1556/P1751: the New message dialog's own rows and results body. Split out of
 * NewMessageDialog.tsx to keep both files under the quality-ratchet limits.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { duplicateNameCounts } from './group/dm-contacts';
import { Link } from 'react-router-dom';
import { QrCode, UserPlus, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ChatPerson } from '@/app/data/chat-service';
import type { HandleMatch } from '@/app/data/contact-code-service';
import { FOCUS_RING, HOVER, InlineError, PersonMark } from './chat-kit';
import { GROUP_COPY } from './group/group-copy';
import { INVITE_PARTNER_PATH } from './chat-view-model';
import type { HandleSearchState, PeopleSearchState } from './use-new-message-search';

// [FOUNDER DECISION: copy] — P1556/P1751 placeholders.
const COPY = copyOf(() => ({ myCode: t`My code`, exactHandle: t`Exact handle` }));
/** The server returns at most this many people per search. */
const PAGE = 20;

const ROW = 'flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium text-foreground';
const ICON = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground';

export function NewMessageTopRows({ onMyCode, onInvite, onNewGroup }: { onMyCode: () => void; onInvite: () => void; onNewGroup: () => void }) {
  useLanguage();
  return (
    <div className="shrink-0 pt-1">
      <button type="button" onClick={onNewGroup} className={cn(ROW, HOVER, FOCUS_RING)}>
        <span className={ICON}>
          <Users className="h-4 w-4" aria-hidden="true" />
        </span>
        {GROUP_COPY.newGroup}
      </button>
      <button type="button" onClick={onMyCode} className={cn(ROW, HOVER, FOCUS_RING)}>
        <span className={ICON}>
          <QrCode className="h-4 w-4" aria-hidden="true" />
        </span>
        {COPY.myCode}
      </button>
      <Link to={INVITE_PARTNER_PATH} onClick={onInvite} className={cn(ROW, HOVER, FOCUS_RING)}>
        <span className={ICON}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
        </span>
        <Trans>Invite a Clarity Partner</Trans>
      </Link>
    </div>
  );
}

export function HandleHitRow({ hit, disabled, onOpen }: { hit: HandleMatch; disabled: boolean; onOpen: () => void }) {
  useLanguage();
  return (
    <div className="pb-1">
      <p className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{COPY.exactHandle}</p>
      <button
        type="button"
        data-testid="new-message-handle-result"
        disabled={disabled}
        onClick={onOpen}
        className={cn('flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left disabled:opacity-60', HOVER, FOCUS_RING)}
      >
        <PersonMark person={hit} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] text-foreground">{hit.name}</span>
          <span className="block break-words text-xs text-muted-foreground">@{hit.slug}</span>
        </span>
      </button>
    </div>
  );
}

function PeopleResultsList({ people, disabled, onPick }: { people: ChatPerson[]; disabled: boolean; onPick: (p: ChatPerson) => void }) {
  useLanguage();
  const counts = duplicateNameCounts(people);
  const subtitle = (p: ChatPerson) => ((counts.get(p.name.trim().toLowerCase()) ?? 0) > 1 && p.slug ? `${p.shared} · @${p.slug}` : p.shared);
  return (
    <>
      <ul aria-label={t`People`}>
        {people.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(p)}
              className={cn('flex min-h-14 w-full items-center gap-3 px-4 text-left disabled:opacity-60', HOVER, FOCUS_RING)}
            >
              <PersonMark person={p} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] text-foreground">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{subtitle(p)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {people.length >= PAGE && <p className="px-4 pt-2 text-xs text-muted-foreground"><Trans>Search to find someone else.</Trans></p>}
    </>
  );
}

function resolveResultsView(query: string, peopleState: PeopleSearchState, handleState: HandleSearchState) {
  const people = peopleState.status === 'ready' ? peopleState.people : [];
  const peopleCurrent = peopleState.status === 'ready' && peopleState.forQuery === query;
  const candidateHit = handleState.status === 'ready' && handleState.forQuery === query ? handleState.hit : null;
  const handleHit = candidateHit && !people.some((p) => p.id === candidateHit.id) ? candidateHit : null;
  const handleFailed = handleState.status === 'error' && handleState.forQuery === query;
  const hasError = peopleState.status === 'error' || handleFailed;
  const showEmpty = peopleCurrent && people.length === 0 && !handleHit && handleState.status !== 'loading' && !hasError;
  return { people, handleHit, hasError, showEmpty };
}

export function NewMessageResults({
  query,
  peopleState,
  handleState,
  busy,
  disabled,
  onPickPerson,
  onPickHandle,
  onRetry,
}: {
  query: string;
  peopleState: PeopleSearchState;
  handleState: HandleSearchState;
  busy: boolean;
  disabled: boolean;
  onPickPerson: (p: ChatPerson) => void;
  onPickHandle: (hit: HandleMatch) => void;
  onRetry: () => void;
}) {
  useLanguage();
  const { people, handleHit, hasError, showEmpty } = resolveResultsView(query, peopleState, handleState);

  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto py-2" data-testid="new-message-people" aria-busy={busy || undefined}>
      {busy && <div role="status" aria-label={t`Searching`} className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-blue-500" />}
      {handleHit && <HandleHitRow hit={handleHit} disabled={disabled || busy} onOpen={() => onPickHandle(handleHit)} />}
      {peopleState.status === 'loading' && (
        <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
          <Trans>Loading…</Trans>
        </p>
      )}
      {hasError && <InlineError message={t`Could not load people. Try again.`} onRetry={onRetry} />}
      {people.length > 0 && <PeopleResultsList people={people} disabled={disabled || busy} onPick={onPickPerson} />}
      {showEmpty && (
        <p className="px-6 py-8 text-center text-sm text-muted-foreground" data-testid="new-message-empty">
          {query
            ? t`No one matches. Type someone's exact @handle, or message people from your groups, events or partnerships.`
            : t`No one to message yet. Type someone's exact @handle, or share your code.`}
        </p>
      )}
    </div>
  );
}
