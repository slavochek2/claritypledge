/**
 * @file CallPeoplePanel.tsx
 * @description P1777: who is in the call. Side panel on desktop, full-height drawer on a phone.
 * A row with a profile address opens it in this window (P1937, founder decision): the list closes and the call screen
 * gives way to the call bar, so the call goes on and the bar returns to it. A plain click opens no second tab of the app
 * (a precaution: a call was reported to drop after one, never reproduced); a Ctrl or Cmd click still does, by choice.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { SHEET_FRAME } from './room/room-style';
import { useSheetAboveKeyboard } from './room/use-sheet-above-keyboard';
import { profilePath } from '@/lib/profile-path';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useRoomCall } from '@/app/contexts/call-context';
import { Input } from '@/components/ui/input';
import { MicOff, X } from 'lucide-react';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { filterPeople, type CallPerson } from './use-call-people';
import { HostRowControls, MuteAllButton, RemovedSection } from './HostPeopleControls';
import type { HostPeople } from './use-host-controls';

const HEAD_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ROW = 'flex min-h-11 items-center gap-3 rounded-md px-3 py-1.5';

/** A plain left click, which the router handles in this window; a modified or other-button click is the browser's. */
const plainClick = (e: MouseEvent<HTMLAnchorElement>) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** P1865: the host's controls sit to the right of the name, outside the profile link, so the link area shrinks to leave room. */
function PersonRow({ person, isGuest, linkable, onOpen, trailing }: { person: CallPerson; isGuest: boolean; linkable: boolean; onOpen: () => void; trailing?: ReactNode }) {
  useLanguage();
  const content = (
    <>
      <GravatarAvatar
        name={person.name}
        photoUrl={person.avatarUrl ?? undefined}
        avatarColor={person.avatarColor ?? undefined}
        isPledger={person.hasPledged}
        size="sm"
      />
      <span className={`min-w-0 flex-1 truncate text-sm font-medium ${person.slug && linkable ? 'text-blue-700 underline-offset-2 group-hover:underline' : ''}`}>{person.name}</span>
      {isGuest && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" data-testid="guest-label"><Trans>guest</Trans></span>}
      {person.where && <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground" data-testid="person-where">{person.where}</span>}
      {person.isLocal && <span className="shrink-0 text-xs text-muted-foreground"><Trans>You</Trans></span>}
      {person.micMuted && (
        <span className="shrink-0 text-muted-foreground">
          <MicOff className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only"><Trans>Microphone off</Trans></span>
        </span>
      )}
    </>
  );
  return (
    <li data-testid="call-people-row" data-identity={person.identity} className={trailing ? 'flex items-center' : undefined}>
      {person.slug && linkable ? (
        <Link
          to={profilePath(person.slug)}
          aria-label={t`Open ${person.name}'s profile`}
          onClick={(e) => { if (plainClick(e)) onOpen(); }}
          className={`${ROW} group hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${trailing ? 'min-w-0 flex-1' : ''}`}
        >
          {content}
        </Link>
      ) : (
        <div className={`${ROW} ${trailing ? 'min-w-0 flex-1' : ''}`}>{content}</div>
      )}
      {trailing}
    </li>
  );
}

/**
 * `action`: P1820, a row above the search (a meeting host's Add people); it renders nothing when it does not apply.
 * `waiting`: P1825, the host's "Waiting to be admitted" section, above the search and outside its filter. While `waitingShown`
 * the heading reads "People" without a count and the in-call list gets its own "In the meeting (n)" subheading.
 */
export function CallPeoplePanel({ people, onClose, mobileDrawer, action, waiting, waitingShown = false, guestIds, profileLinks = true, host = null }: { people: CallPerson[]; onClose: () => void; mobileDrawer?: boolean; action?: ReactNode; waiting?: ReactNode; waitingShown?: boolean; guestIds?: ReadonlySet<string>; profileLinks?: boolean; host?: HostPeople | null }) {
  useLanguage();
  const [query, setQuery] = useState('');
  // P1809 D4: a guest's held account has nowhere to go outside its meeting, so its panel is given no profile links. Read
  // here too (review round 1): a guest's call screen never minimises, so a link would change the address unseen.
  const ctx = useRoomCall();
  const linkable = profileLinks && ctx?.held !== true;
  // P1937 review round 1 (Gemini 1, Codex 1): the screen is minimised here, not only on the route change, because the
  // same person's profile may already be the page under the call (Return to call keeps the address).
  const openProfile = () => {
    onClose();
    ctx?.setScreenOpen(false);
  };
  const shown = filterPeople(people, query);
  const root = useRef<HTMLElement>(null);
  // Focus moves into the list when it opens (review: Codex 10): on a phone it covers the call, so Tab and Escape act here.
  useEffect(() => { root.current?.focus(); }, []);
  const containerClass = mobileDrawer ? SHEET_FRAME.phone : SHEET_FRAME.desktop;
  const aboveKeyboard = useSheetAboveKeyboard(!mobileDrawer);
  return (
    // Escape handling only; the focusable controls inside are the interactive elements.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      ref={root}
      aria-label={t`People`}
      tabIndex={-1}
      data-testid="call-people-panel"
      className={containerClass}
      style={aboveKeyboard}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{waitingShown ? t`People` : t`People (${people.length})`}</h2>
        {host && <MuteAllButton people={people} host={host} />}
        <button type="button" aria-label={t`Close people`} title={t`Close people`} data-testid="call-people-close" onClick={onClose} className={HEAD_BTN}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {action}
      {waiting}
      <div className="shrink-0 border-b p-3">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t`Find a person`}
          placeholder={t`Find a person`}
          data-testid="call-people-search"
          className="min-h-10"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {waitingShown && <h3 className="px-3 py-1 text-sm font-semibold"><Trans>In the meeting ({people.length})</Trans></h3>}
        {shown.length === 0 ? (
          <p className="px-3 py-2 text-sm text-muted-foreground"><Trans>Nobody by that name</Trans></p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {shown.map((p) => {
              const guest = guestIds?.has(p.identity) === true;
              return <PersonRow key={p.identity} person={p} isGuest={guest} linkable={linkable} onOpen={openProfile} trailing={host && !p.isLocal ? <HostRowControls person={p} host={host} guest={guest} /> : undefined} />;
            })}
          </ul>
        )}
        {host && <RemovedSection host={host} />}
      </div>
    </aside>
  );
}
