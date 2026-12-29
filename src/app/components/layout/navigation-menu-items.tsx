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
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { forwardRef, type ReactNode } from 'react';
import { Link, useLocation, type LinkProps } from 'react-router-dom';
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
  CircleHelpIcon,
  GaugeIcon,
} from 'lucide-react';
import { useNavAuthState } from '@/hooks/use-nav-auth-state';
import { useGetAppRowVisible } from '@/hooks/use-pwa-install';
import { UseCasesDropdownEntry, UseCasesMobileEntry } from './use-cases-entry';
import { isStoreApp } from '@/lib/store-app';
import { useAuth } from '@/auth';
import { useMyPlan } from '@/app/components/plans/use-my-plan';
import { USAGE_PATH, usageSummary } from '@/app/components/plans/plan-usage-model';
import { EVENTS_NAV_TO, PRICING_PATHS, PUBLIC_NAV_GROUPS, isEventsNavActive } from './nav-links';
import { useHelpVisible } from './app-shell/help-entry';

/** The signed-in shell's middle section (founder 2026-12-18): Use cases, then the Learn rows. */
let ABOUT_GROUP_LABEL = follow(() => t`About ClarityPledge`, (words) => { ABOUT_GROUP_LABEL = words; });
/** Read when drawn: the list's words follow the language. */
const learnItems = () => PUBLIC_NAV_GROUPS.find((g) => g.id === 'learn')?.items ?? [];
/** Pricing's label, path and icon come from the one nav list; in the shell it sits under "Your account". */
const pricingItem = () => PUBLIC_NAV_GROUPS.flatMap((g) => [...g.items]).find((i) => i.to === '/pricing');

/** P1555: Help lives in the shell menu, not the sidebar; hidden where help-entry.ts hides it. Shell only:
 *  the hook needs the shell's providers, so it renders only when the caller is the signed-in shell. */
function HelpRow({ variant, className, iconClass, onItemClick }: { variant: 'dropdown' | 'rows'; className: string; iconClass: string; onItemClick: () => void }) {
  const visible = useHelpVisible();
  const { pathname } = useLocation();
  if (!visible) return null;
  const current = isEntryActive('/support', pathname) ? 'page' : undefined;
  const link = (
    <Link to="/support" aria-current={current} className={`${className}${current ? ' font-semibold text-foreground' : ''}`} onClick={onItemClick}>
      <CircleHelpIcon className={iconClass} />
      <Trans>Help</Trans>
    </Link>
  );
  return variant === 'dropdown' ? <DropdownMenuItem asChild>{link}</DropdownMenuItem> : link;
}

/** The signed-in account block. Not part of PUBLIC_NAV_GROUPS: these three carry test
 *  ids, a sign-out handler and no icon-from-data, so they stay hand-written — the same
 *  reasoning that keeps Take the Pledge / Log In / Create Account out of that list. */
let ACCOUNT_GROUP_LABEL = follow(() => t`Your account`, (words) => { ACCOUNT_GROUP_LABEL = words; });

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

/** A router link that marks itself as the current page, the way the menu's other rows do. Forwards its ref and
 *  props, because DropdownMenuItem asChild hands the menu-item role and handlers to its child. */
const ActiveLink = forwardRef<HTMLAnchorElement, LinkProps & { to: string; className: string }>(function ActiveLink({ to, className, ...rest }, ref) {
  const { pathname } = useLocation();
  const active = isEntryActive(to, pathname);
  return <Link ref={ref} to={to} aria-current={active ? 'page' : undefined} className={`${className}${active ? ' font-semibold text-foreground' : ''}`} {...rest} />;
});

type GetAppSource = 'avatar_menu' | 'public_menu';
const trackGetApp = (source: GetAppSource) => analytics.track('pwa_install_prompted', { source, via: 'app_page' });

/** P1901: "Get the app" opens /app. Renders nothing when there is nothing to offer. */
function GetAppMobileRow({ className, iconClass, onDone, source = 'avatar_menu' }: { className: string; iconClass: string; onDone: () => void; source?: GetAppSource }) {
  if (!useGetAppRowVisible()) return null;
  return (
    <ActiveLink to="/app" className={className} onClick={() => { trackGetApp(source); onDone(); }}>
      <DownloadIcon className={iconClass} />
      <Trans>Get the app</Trans>
    </ActiveLink>
  );
}

function GetAppDropdownItem({ source = 'avatar_menu', onDone }: { source?: GetAppSource; onDone?: () => void }) {
  if (!useGetAppRowVisible()) return null;
  return (
    <DropdownMenuItem asChild>
      <ActiveLink to="/app" className="cursor-pointer" onClick={() => { trackGetApp(source); onDone?.(); }}>
        <DownloadIcon className="w-4 h-4 mr-2" />
        <Trans>Get the app</Trans>
      </ActiveLink>
    </DropdownMenuItem>
  );
}

/** P1903: menus that draw no account block (logged out, or a member reading the website) offer the app too. */
function PublicGetApp({ omitAccountGroup, children }: { omitAccountGroup: boolean; children: ReactNode }) {
  const { showUserMenu, showPublicCTAs } = useNavAuthState();
  // Hidden row, no wrapper: otherwise its divider stays behind.
  const offered = useGetAppRowVisible();
  return offered && (showPublicCTAs || (showUserMenu && omitAccountGroup)) ? <>{children}</> : null;
}

/** P1892 (founder, 2026-12-24): Usage is its own row, with how much is used and when it renews. The menu's content exists only
 *  while it is open, so this is one read per opening. Until the answer is there, or without one, the row is only its name. */
function UsageRow({ variant, className, iconClass, onItemClick }: { variant: 'dropdown' | 'rows'; className: string; iconClass: string; onItemClick?: () => void }) {
  useLanguage();
  const { user } = useAuth();
  const plan = useMyPlan(user?.id);
  const summary = plan && usageSummary(plan, new Date());
  const link = (
    <ActiveLink to={USAGE_PATH} className={className} onClick={onItemClick} data-testid="menu-usage">
      <GaugeIcon className={iconClass} />
      <Trans>Usage</Trans>
      {summary && <>{' '}<span className="ml-auto whitespace-nowrap pl-3 text-xs font-normal text-muted-foreground">{summary}</span></>}
    </ActiveLink>
  );
  return variant === 'dropdown' ? <DropdownMenuItem asChild>{link}</DropdownMenuItem> : link;
}

/** The signed-in account block, sheet/mobile rows. */
function AccountGroupMobile({ className, iconClass, labelClass, testIds, onItemClick, onSignOut, shell = false }: {
  className: string; iconClass: string; labelClass: string; testIds: boolean; onItemClick: () => void; onSignOut: () => void; shell?: boolean;
}) {
  useLanguage();
  const PRICING_ITEM = pricingItem();
  return (
  <div
    role="group"
    aria-labelledby={groupHeadingId(ACCOUNT_GROUP_LABEL)}
    className="mt-3 border-t border-border pt-3 flex flex-col"
  >
    <div id={groupHeadingId(ACCOUNT_GROUP_LABEL)} className={labelClass}>
      {ACCOUNT_GROUP_LABEL}
    </div>
    {shell && PRICING_ITEM && !isStoreApp() && (
      <ActiveLink to={PRICING_ITEM.to} className={className} onClick={onItemClick}>
        <PRICING_ITEM.Icon className={iconClass} />
        {PRICING_ITEM.label}
      </ActiveLink>
    )}
    {shell && <UsageRow variant="rows" className={className} iconClass={iconClass} onItemClick={onItemClick} />}
    {!shell && <GetAppMobileRow className={className} iconClass={iconClass} onDone={onItemClick} />}
    {!shell && (
      <Link
        to="/sessions"
        className={className}
        onClick={onItemClick}
      >
        <HistoryIcon className={iconClass} />
        <Trans>Session History</Trans>
      </Link>
    )}
    <Link
      to="/settings"
      className={className}
      onClick={onItemClick}
      data-testid={testIds ? 'settings' : undefined}
    >
      <SettingsIcon className={iconClass} />
      <Trans>Settings</Trans>
    </Link>
    {shell && <GetAppMobileRow className={className} iconClass={iconClass} onDone={onItemClick} />}
    <button
      onClick={onSignOut}
      className={className}
      data-testid={testIds ? 'sign-out' : undefined}
    >
      <LogOutIcon className={iconClass} />
      <Trans>Log Out</Trans>
    </button>
  </div>
  );
}

/** The signed-in account block, dropdown items. */
function AccountGroupDropdown({ testIds, onSignOut, shell = false }: { testIds: boolean; onSignOut: () => void; shell?: boolean }) {
  useLanguage();
  const PRICING_ITEM = pricingItem();
  return (
  <DropdownMenuGroup>
    <DropdownMenuSeparator />
    <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
      {ACCOUNT_GROUP_LABEL}
    </DropdownMenuLabel>
    {shell && PRICING_ITEM && !isStoreApp() && (
      <DropdownMenuItem asChild>
        <ActiveLink to={PRICING_ITEM.to} className="cursor-pointer">
          <PRICING_ITEM.Icon className="w-4 h-4 mr-2" />
          {PRICING_ITEM.label}
        </ActiveLink>
      </DropdownMenuItem>
    )}
    {shell && <UsageRow variant="dropdown" className="cursor-pointer" iconClass="w-4 h-4 mr-2" />}
    {!shell && <GetAppDropdownItem />}
    {!shell && (
      <DropdownMenuItem asChild>
        <Link to="/sessions" className="cursor-pointer">
          <HistoryIcon className="w-4 h-4 mr-2" />
          <Trans>Session History</Trans>
        </Link>
      </DropdownMenuItem>
    )}
    <DropdownMenuItem asChild data-testid={testIds ? 'settings' : undefined}>
      <Link to="/settings" className="cursor-pointer">
        <SettingsIcon className="w-4 h-4 mr-2" />
        <Trans>Settings</Trans>
      </Link>
    </DropdownMenuItem>
    {shell && <GetAppDropdownItem />}
    <DropdownMenuItem
      onClick={onSignOut}
      className="cursor-pointer"
      data-testid={testIds ? 'sign-out' : undefined}
    >
      <LogOutIcon className="w-4 h-4 mr-2" />
      <Trans>Log Out</Trans>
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

/** In the signed-in shell Pricing moves from the app rows to "Your account" (founder 2026-12-18). */
function shellOmissions(omit: readonly string[], shell: boolean): readonly string[] {
  return shell ? [...omit, ...PRICING_PATHS] : omit;
}

/** P1840: the Android store app's menu links to no payment page (P1738 D7, D20). */
function withStoreAppOmissions(omit: readonly string[]): readonly string[] {
  return isStoreApp() ? [...omit, ...PRICING_PATHS] : omit;
}

/** The signed-in shell's own rows after the app rows (founder 2026-12-18): Session History, Help, then
 *  "About ClarityPledge" (Use cases, Blog, Manifesto, About). Sheet/mobile rows. */
function ShellSectionsRows({ linkClass, iconClass, labelClass, onItemClick }: { linkClass: string; iconClass: string; labelClass: string; onItemClick: () => void }) {
  useLanguage();
  return (
    <>
            <Link to="/sessions" className={linkClass} onClick={onItemClick}>
              <HistoryIcon className={iconClass} />
              <Trans>Session History</Trans>
            </Link>
            <HelpRow variant="rows" className={linkClass} iconClass={iconClass} onItemClick={onItemClick} />
            <div role="group" aria-labelledby={groupHeadingId(ABOUT_GROUP_LABEL)} className="mt-3 border-t border-border pt-3 flex flex-col">
              <div id={groupHeadingId(ABOUT_GROUP_LABEL)} className={labelClass}>{ABOUT_GROUP_LABEL}</div>
              <UseCasesMobileEntry linkClass={linkClass} iconClass={iconClass} onItemClick={onItemClick} />
              {learnItems().map((item) =>
                'external' in item && item.external ? (
                  <a key={item.to} href={item.to} className={linkClass} onClick={onItemClick} target="_blank" rel="noopener noreferrer">
                    <item.Icon className={iconClass} />
                    {item.label}
                  </a>
                ) : (
                  <ActiveLink key={item.to} to={item.to} className={linkClass} onClick={onItemClick}>
                    <item.Icon className={iconClass} />
                    {item.label}
                  </ActiveLink>
                ),
              )}
            </div>
          </>
  );
}

/** The same, as dropdown items. */
function ShellSectionsDropdown({ onItemClick }: { onItemClick: () => void }) {
  useLanguage();
  return (
    <>
          <DropdownMenuItem asChild>
            <Link to="/sessions" className="cursor-pointer">
              <HistoryIcon className="w-4 h-4 mr-2" />
              <Trans>Session History</Trans>
            </Link>
          </DropdownMenuItem>
          <HelpRow variant="dropdown" className="cursor-pointer" iconClass="w-4 h-4 mr-2" onItemClick={onItemClick} />
          <DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {ABOUT_GROUP_LABEL}
            </DropdownMenuLabel>
            <UseCasesDropdownEntry onItemClick={onItemClick} />
            {learnItems().map((item) => (
              <DropdownMenuItem key={item.to} asChild>
                {'external' in item && item.external ? (
                  <a href={item.to} className="cursor-pointer flex items-center" target="_blank" rel="noopener noreferrer">
                    <item.Icon className="w-4 h-4 mr-2" />
                    {item.label}
                  </a>
                ) : (
                  <ActiveLink to={item.to} className="cursor-pointer" onClick={onItemClick}>
                    <item.Icon className="w-4 h-4 mr-2" />
                    {item.label}
                  </ActiveLink>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </>
  );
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
  /** Leave out the signed-in account block: the public site's own menus pass it where the account is shown
      elsewhere (simple-navigation.tsx). The shell's menus no longer do (founder 2026-12-18). */
  omitAccountGroup?: boolean;
  /** P1512: destinations the signed-in shell's own nav already lists (Feed, Groups, Events ...). The menu
      leaves them out rather than repeat the nav beside it. Callers derive the list from the shell entries
      (shellNavDestinations); the public top nav passes nothing and keeps every item. */
  omitDestinations?: readonly string[];
  /** The signed-in shell's menus (desktop avatar menu, phone Me sheet), founder 2026-12-18: after the app rows,
      Session History and Help, an "About ClarityPledge" section (the Use cases submenu, Blog, Manifesto, About),
      and "Your account" with Pricing first. Pricing leaves the app rows. Public menus never pass it. */
  shellMenu?: boolean;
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
  shellMenu = false,
  flat = false,
}: NavigationMenuItemsProps) {
  useLanguage();
  // Exactly one of these is true at any time (`showPublicCTAs = !showUserMenu`,
  // use-nav-auth-state.ts) — so the public sections below render unconditionally
  // and only the account block branches.
  const { showUserMenu, showPublicCTAs } = useNavAuthState();
  const { pathname } = useLocation();
  const shell = shellMenu;
  const groups = visibleGroups(withStoreAppOmissions(shellOmissions(omitDestinations, shell)), flat);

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

        {shell && <ShellSectionsRows linkClass={mobileLinkClass} iconClass={iconClass} labelClass={groupLabelClass} onItemClick={handleItemClick} />}

        <PublicGetApp omitAccountGroup={omitAccountGroup}>
          <div className="mt-3 border-t border-border pt-3 flex flex-col">
            <GetAppMobileRow className={mobileLinkClass} iconClass={iconClass} onDone={handleItemClick} source="public_menu" />
          </div>
        </PublicGetApp>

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
              <Trans>Take the Pledge</Trans>
            </Link>
            {!hideLoginItem && (
              <Link
                to="/login"
                className={mobileLinkClass}
                onClick={handleItemClick}
                data-testid={includeTestIds ? 'login-option' : undefined}
              >
                <LogIn className={iconClass} />
                <Trans>Log In</Trans>
              </Link>
            )}
            <Link
              to="/signup"
              className={mobileLinkClass}
              onClick={handleItemClick}
              data-testid={includeTestIds ? 'create-account-option' : undefined}
            >
              <UserPlusIcon className={iconClass} />
              <Trans>Create Account</Trans>
            </Link>
          </div>
        )}

        {/* Signed-in account actions — the fourth group (P1310) */}
        {showUserMenu && !omitAccountGroup && (
          <AccountGroupMobile
            className={mobileLinkClass} iconClass={iconClass} labelClass={groupLabelClass} testIds={includeTestIds}
            onItemClick={handleItemClick} onSignOut={handleSignOut} shell={shell}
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

      {shell && <ShellSectionsDropdown onItemClick={handleItemClick} />}

      <PublicGetApp omitAccountGroup={omitAccountGroup}>
        <DropdownMenuSeparator />
        <GetAppDropdownItem source="public_menu" onDone={onItemClick} />
      </PublicGetApp>

      {/* Signed-out account actions */}
      {showPublicCTAs && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild data-testid={includeTestIds ? 'take-pledge' : undefined}>
            <Link to="/sign-pledge" className="cursor-pointer">
              <FileTextIcon className="w-4 h-4 mr-2" />
              <Trans>Take the Pledge</Trans>
            </Link>
          </DropdownMenuItem>
          {!hideLoginItem && (
            <DropdownMenuItem asChild data-testid={includeTestIds ? 'login-option' : undefined}>
              <Link to="/login" className="cursor-pointer">
                <LogIn className="w-4 h-4 mr-2" />
                <Trans>Log In</Trans>
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild data-testid={includeTestIds ? 'create-account-option' : undefined}>
            <Link to="/signup" className="cursor-pointer">
              <UserPlusIcon className="w-4 h-4 mr-2" />
              <Trans>Create Account</Trans>
            </Link>
          </DropdownMenuItem>
        </>
      )}

      {/* Signed-in account actions — the fourth group (P1310) */}
      {showUserMenu && !omitAccountGroup && (
        <AccountGroupDropdown testIds={includeTestIds} onSignOut={onSignOut} shell={shell} />
      )}
    </>
  );
}
