/**
 * @file navigation-menu-items.tsx
 * @description The menu behind the hamburger (logged out) and the avatar (logged in).
 *
 * ONE structure, BOTH auth states (P1310). Everyone sees the same public sections —
 * Use cases / Product / Learn, read from `PUBLIC_NAV_GROUPS` — and then one account
 * block that differs by state:
 *   · signed out → Take the Pledge, Log In, Create Account
 *   · signed in  → "Your account": Session History, Settings, Log Out
 *
 * Before P1310 the signed-in branch hand-wrote its own seven items (Session History,
 * Pledgers, Manifesto, Blog, About, Settings, Log Out) while the signed-out branch
 * mapped the shared list. Two consequences the founder hit on a phone: a signed-in
 * person got NO section headings at all, and Use cases, Pricing, Feed and Groups were
 * missing from their menu entirely — reachable only by signing out or typing the URL.
 * That is the same duplication P1087 removed from the two public menus, left alive in
 * the third branch; one list is what makes the three unable to drift again.
 *
 * Supports two variants:
 * - 'dropdown' (default): desktop dropdown menus (uses DropdownMenuItem)
 * - 'mobile': mobile menu (plain Links with mobile styling)
 */
import { Link, useLocation } from 'react-router-dom';
import { analytics } from '@/lib/mixpanel';
import {
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  LogOutIcon,
  LogIn,
  SettingsIcon,
  FileTextIcon,
  UserPlusIcon,
  HistoryIcon,
  DownloadIcon,
} from 'lucide-react';
import { useNavAuthState } from '@/hooks/use-nav-auth-state';
import { useInstallMenuAction } from '@/hooks/use-pwa-install';
import { UseCasesDropdownEntry, UseCasesMobileEntry } from './use-cases-entry';
import { isStoreApp } from '@/lib/store-app';
import { EVENTS_NAV_TO, PRICING_PATHS, PUBLIC_NAV_GROUPS, isEventsNavActive } from './nav-links';

/** The signed-in account block. Not part of PUBLIC_NAV_GROUPS: these three carry test
 *  ids, a sign-out handler and no icon-from-data, so they stay hand-written — the same
 *  reasoning that keeps Take the Pledge / Log In / Create Account out of that list. */
const ACCOUNT_GROUP_LABEL = 'Your account';

/**
 * Is this menu entry the page you are on?
 *
 * Exact-match for everything except Groups, which owns a SUBTREE: a visitor who opens a
 * group or an event is still under that entry, and `nav-links.ts` exports
 * `isEventsNavActive` for exactly this (it covers `/groups/:slug` and `/events/:slug`).
 * Both menus compared paths with `===` before P1310 and so went dark the moment anyone
 * clicked through — the desktop top-nav row next to them has always used the helper.
 * Found by adversarial review; pre-existing, not introduced by the P1310 rewrite.
 */
function isEntryActive(to: string, pathname: string): boolean {
  return to === EVENTS_NAV_TO ? isEventsNavActive(pathname) : to === pathname;
}

/** P1593: "Install as app", first row of the account block. Renders nothing when there is nothing to offer. */
function InstallMobileRow({ className, iconClass, onDone }: { className: string; iconClass: string; onDone: () => void }) {
  const install = useInstallMenuAction();
  if (!install) return null;
  return (
    <button type="button" onClick={() => { onDone(); install(); }} className={className}>
      <DownloadIcon className={iconClass} />
      Install as app
    </button>
  );
}

function InstallDropdownItem() {
  const install = useInstallMenuAction();
  if (!install) return null;
  return (
    <DropdownMenuItem onClick={install} className="cursor-pointer">
      <DownloadIcon className="w-4 h-4 mr-2" />
      Install as app
    </DropdownMenuItem>
  );
}

/** The signed-in account block, sheet/mobile rows. */
function AccountGroupMobile({ className, iconClass, labelClass, testIds, onItemClick, onSignOut }: {
  className: string; iconClass: string; labelClass: string; testIds: boolean; onItemClick: () => void; onSignOut: () => void;
}) {
  return (
  <div
    role="group"
    aria-labelledby={groupHeadingId(ACCOUNT_GROUP_LABEL)}
    className="mt-3 border-t border-border pt-3 flex flex-col"
  >
    <div id={groupHeadingId(ACCOUNT_GROUP_LABEL)} className={labelClass}>
      {ACCOUNT_GROUP_LABEL}
    </div>
    <InstallMobileRow className={className} iconClass={iconClass} onDone={onItemClick} />
    <Link
      to="/sessions"
      className={className}
      onClick={onItemClick}
    >
      <HistoryIcon className={iconClass} />
      Session History
    </Link>
    <Link
      to="/settings"
      className={className}
      onClick={onItemClick}
      data-testid={testIds ? 'settings' : undefined}
    >
      <SettingsIcon className={iconClass} />
      Settings
    </Link>
    <button
      onClick={onSignOut}
      className={className}
      data-testid={testIds ? 'sign-out' : undefined}
    >
      <LogOutIcon className={iconClass} />
      Log Out
    </button>
  </div>
  );
}

/** The signed-in account block, dropdown items. */
function AccountGroupDropdown({ testIds, onSignOut }: { testIds: boolean; onSignOut: () => void }) {
  return (
  <DropdownMenuGroup>
    <DropdownMenuSeparator />
    <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {ACCOUNT_GROUP_LABEL}
    </DropdownMenuLabel>
    <InstallDropdownItem />
    <DropdownMenuItem asChild>
      <Link to="/sessions" className="cursor-pointer">
        <HistoryIcon className="w-4 h-4 mr-2" />
        Session History
      </Link>
    </DropdownMenuItem>
    <DropdownMenuItem asChild data-testid={testIds ? 'settings' : undefined}>
      <Link to="/settings" className="cursor-pointer">
        <SettingsIcon className="w-4 h-4 mr-2" />
        Settings
      </Link>
    </DropdownMenuItem>
    <DropdownMenuItem
      onClick={onSignOut}
      className="cursor-pointer"
      data-testid={testIds ? 'sign-out' : undefined}
    >
      <LogOutIcon className="w-4 h-4 mr-2" />
      Log Out
    </DropdownMenuItem>
  </DropdownMenuGroup>
  );
}

/** Stable DOM id for a group heading, shared by the label and its `aria-labelledby`. */
function groupHeadingId(label: string): string {
  return `nav-group-${label.replace(/\s+/g, '-').toLowerCase()}`;
}

/**
 * PUBLIC_NAV_GROUPS without the destinations `omit` lists, and without a group left empty (its
 * heading goes with its last item). Nothing omitted: the structure itself, so the public menus are untouched.
 */
function visibleGroups(omit: readonly string[], flat: boolean) {
  const kept = omit.length === 0 ? PUBLIC_NAV_GROUPS : PUBLIC_NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => !omit.includes(item.to)) })).filter(
    (group) => group.items.length > 0,
  );
  // Flat: what is left as plain rows under no heading (a lone heading over one row is noise).
  const items = kept.flatMap((group) => group.items);
  return flat ? (items.length > 0 ? [{ label: '', items }] : []) : kept;
}

/** P1840: the Android store app's menu links to no payment page (P1738 D7, D20). */
function withStoreAppOmissions(omit: readonly string[]): readonly string[] {
  return isStoreApp() ? [...omit, ...PRICING_PATHS] : omit;
}

interface NavigationMenuItemsProps {
  onSignOut: () => void;
  includeTestIds?: boolean;
  /** 'dropdown' for desktop, 'mobile' for mobile menu */
  /** 'sheet' is 'mobile' drawn for a modal sheet: one left edge, one icon size, 44px rows (the phone Me sheet). */
  variant?: 'dropdown' | 'mobile' | 'sheet';
  /** Called when a menu item is clicked (useful for closing mobile menu) */
  onItemClick?: () => void;
  /** P856: hide the Log In item — used by the desktop header dropdown, where
      Log in is a visible link next to the main CTA. LiveSessionBanner and the
      mobile menu are the surfaces with no visible login elsewhere, so no caller
      passes this to them and the item shows there.
      P1310: BOTH variants now honour the prop. It used to be read only by the
      dropdown, so a caller passing it to the mobile menu would have been silently
      ignored — which is a worse contract than hiding the item, and the sentence
      above had documented the old behaviour as if it were a guarantee. */
  hideLoginItem?: boolean;
  /** P1512: the phone "Me" sheet lists the signed-in account block (Session History, Settings,
      Log Out) itself, right under the person's own entries, so it is not repeated at the end of
      a long list. Public sections and the signed-out actions are unaffected. */
  omitAccountGroup?: boolean;
  /** P1512: destinations the signed-in shell's own nav already lists (Feed, Groups, Events ...). The menu
      leaves them out rather than repeat the nav beside it. Callers derive the list from the shell entries
      (shellNavDestinations); the public top nav passes nothing and keeps every item. */
  omitDestinations?: readonly string[];
  /** P1512: the public-site entry after the sections, in place of the public groups the signed-in shell's menus
      leave out. Since 2026-11-12 it is a "Use cases" submenu (use-cases-entry.tsx), not a "ClarityPledge website"
      row that silently opened /builders. */
  websiteLink?: boolean;
  /** P1512: the signed-in shell's menus draw no public group headings: what survives the omissions is plain rows. */
  flat?: boolean;
}

export function NavigationMenuItems({
  onSignOut,
  includeTestIds = false,
  variant = 'dropdown',
  onItemClick,
  hideLoginItem = false,
  omitAccountGroup = false,
  omitDestinations = [],
  websiteLink = false,
  flat = false,
}: NavigationMenuItemsProps) {
  // Exactly one of these is true at any time (`showPublicCTAs = !showUserMenu`,
  // use-nav-auth-state.ts) — so the public sections below render unconditionally
  // and only the account block branches.
  const { showUserMenu, showPublicCTAs } = useNavAuthState();
  const { pathname } = useLocation();
  const groups = visibleGroups(withStoreAppOmissions(omitDestinations), flat);

  const handleItemClick = () => {
    onItemClick?.();
  };

  const handleSignOut = () => {
    onSignOut();
    onItemClick?.();
  };

  // Mobile variant - plain Links with mobile styling
  if (variant === 'mobile' || variant === 'sheet') {
    const sheet = variant === 'sheet';
    const mobileLinkClass = sheet
      ? "flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left text-base font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      : "text-left text-base font-medium hover:text-primary transition-colors py-2";
    const groupLabelClass = sheet
      ? "px-2 pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground"
      : "px-1 pt-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground";
    const iconClass = sheet ? "h-5 w-5 shrink-0" : "w-4 h-4 inline mr-2";

    return (
      <>
        {/* P1087: ONE grouped structure, shared with the dropdown below. Every group
            carries a label — labelling only "Use cases" made the rest read as
            leftovers, which is the "bit of chaos" the founder named. */}
        {groups.map((group) => (
          // role="group" + aria-labelledby, not a bare styled div: the desktop
          // dropdown gets real grouping semantics from Radix's DropdownMenuGroup /
          // DropdownMenuLabel, and without this the mobile menu announced one flat
          // undifferentiated list — the visual grouping existed only for sighted
          // users (adversarial review, P1087).
          <div
            key={group.label}
            role={flat ? undefined : 'group'}
            aria-labelledby={flat ? undefined : groupHeadingId(group.label)}
            className="flex flex-col"
          >
            {!flat && (
              <div id={groupHeadingId(group.label)} className={groupLabelClass}>
                {group.label}
              </div>
            )}
            {group.items.map((item) =>
              'external' in item && item.external ? (
                <a
                  key={item.to}
                  href={item.to}
                  className={mobileLinkClass}
                  onClick={handleItemClick}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <item.Icon className={iconClass} />
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={isEntryActive(item.to, pathname) ? 'page' : undefined}
                  className={`${mobileLinkClass}${isEntryActive(item.to, pathname) ? ' font-semibold text-foreground' : ''}`}
                  onClick={() => {
                    if (item.to === EVENTS_NAV_TO) {
                      analytics.track('org_events_nav_clicked', { source: 'mobile_menu' });
                    }
                    handleItemClick();
                  }}
                >
                  <item.Icon className={iconClass} />
                  {item.label}
                </Link>
              )
            )}
          </div>
        ))}

        {websiteLink && <UseCasesMobileEntry linkClass={mobileLinkClass} iconClass={iconClass} onItemClick={handleItemClick} />}

        {/* Signed-out account actions */}
        {showPublicCTAs && (
          <div className="mt-3 border-t border-border pt-3 flex flex-col">
            <Link
              to="/sign-pledge"
              className={mobileLinkClass}
              onClick={handleItemClick}
              data-testid={includeTestIds ? 'take-pledge' : undefined}
            >
              <FileTextIcon className={iconClass} />
              Take the Pledge
            </Link>
            {!hideLoginItem && (
              <Link
                to="/login"
                className={mobileLinkClass}
                onClick={handleItemClick}
                data-testid={includeTestIds ? 'login-option' : undefined}
              >
                <LogIn className={iconClass} />
                Log In
              </Link>
            )}
            <Link
              to="/signup"
              className={mobileLinkClass}
              onClick={handleItemClick}
              data-testid={includeTestIds ? 'create-account-option' : undefined}
            >
              <UserPlusIcon className={iconClass} />
              Create Account
            </Link>
          </div>
        )}

        {/* Signed-in account actions — the fourth group (P1310) */}
        {showUserMenu && !omitAccountGroup && (
          <AccountGroupMobile
            className={mobileLinkClass} iconClass={iconClass} labelClass={groupLabelClass} testIds={includeTestIds}
            onItemClick={handleItemClick} onSignOut={handleSignOut}
          />
        )}
      </>
    );
  }

  // Dropdown variant (default) - for desktop dropdown menus
  return (
    <>
      {/* P1087: same PUBLIC_NAV_GROUPS as the mobile menu, so the two can no longer
          drift in ORDER — before this they listed identical items in two different
          sequences, which no test would have caught. */}
      {groups.map((group) => (
        <DropdownMenuGroup key={group.label}>
          {!flat && (
            <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </DropdownMenuLabel>
          )}
          {group.items.map((item) => (
            <DropdownMenuItem key={item.to} asChild>
              {'external' in item && item.external ? (
                <a
                  href={item.to}
                  className="cursor-pointer flex items-center"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <item.Icon className="w-4 h-4 mr-2" />
                  {item.label}
                </a>
              ) : (
                <Link
                  to={item.to}
                  aria-current={isEntryActive(item.to, pathname) ? 'page' : undefined}
                  className={`cursor-pointer${isEntryActive(item.to, pathname) ? ' font-semibold text-foreground' : ''}`}
                  onClick={() => {
                    if (item.to === EVENTS_NAV_TO) {
                      analytics.track('org_events_nav_clicked', { source: 'desktop_dropdown' });
                    }
                  }}
                >
                  <item.Icon className="w-4 h-4 mr-2" />
                  {item.label}
                </Link>
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      ))}

      {websiteLink && <UseCasesDropdownEntry onItemClick={handleItemClick} />}

      {/* Signed-out account actions */}
      {showPublicCTAs && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild data-testid={includeTestIds ? 'take-pledge' : undefined}>
            <Link to="/sign-pledge" className="cursor-pointer">
              <FileTextIcon className="w-4 h-4 mr-2" />
              Take the Pledge
            </Link>
          </DropdownMenuItem>
          {!hideLoginItem && (
            <DropdownMenuItem asChild data-testid={includeTestIds ? 'login-option' : undefined}>
              <Link to="/login" className="cursor-pointer">
                <LogIn className="w-4 h-4 mr-2" />
                Log In
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild data-testid={includeTestIds ? 'create-account-option' : undefined}>
            <Link to="/signup" className="cursor-pointer">
              <UserPlusIcon className="w-4 h-4 mr-2" />
              Create Account
            </Link>
          </DropdownMenuItem>
        </>
      )}

      {/* Signed-in account actions — the fourth group (P1310) */}
      {showUserMenu && !omitAccountGroup && (
        <AccountGroupDropdown testIds={includeTestIds} onSignOut={onSignOut} />
      )}
    </>
  );
}
