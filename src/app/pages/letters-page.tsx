/**
 * @file letters-page.tsx
 * @description P660: Letters page — single page with three tabs: Drafts, Sent, Inbox.
 * Route: /letters — tab state via ?tab=drafts|sent|inbox search param.
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useCallback, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Lock, Globe } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { Button } from '@/components/ui/button';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { DraftsTab } from '@/app/components/letters/drafts-tab';
import { SentTab } from '@/app/components/letters/sent-tab';
import { InboxTab } from '@/app/components/letters/inbox-tab';
import { useUnreadLetterCount } from '@/app/hooks/useUnreadLetterCount';
import { useOpenLiveInvite } from '@/app/hooks/useOpenLiveInvite';
import { docsService } from '@/app/data/docs-service';
import type { ContentVisibility } from '@/app/types';
import { PageFrame, PageHeader } from '@/app/components/layout/page-header';

const VALID_TABS = ['drafts', 'sent', 'inbox'] as const;
type TabValue = (typeof VALID_TABS)[number];

export function LettersPage() {
  useLanguage();
  const navigate = useNavigate();
  const { user, isLoading, sessionChecked } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { count: unreadCount } = useUnreadLetterCount();
  const { invite: openInvite } = useOpenLiveInvite();
  const [creating, setCreating] = useState(false);

  // Determine active tab from URL
  // P725: default landing tab is Inbox (was Drafts) to prioritise incoming letters.
  const tabParam = searchParams.get('tab');
  const activeTab: TabValue =
    tabParam && VALID_TABS.includes(tabParam as TabValue)
      ? (tabParam as TabValue)
      : 'inbox';

  // P1364: tab switches REPLACE, as on /feed and /stake — Back leaves /letters instead of
  // stepping through the tabs the reader clicked (supersedes P893's one-entry-per-click).
  // P893's dedupe stays: Radix TabsTrigger fires onValueChange twice per click (focus
  // activation + click), and one URL write per click is still the contract.
  const lastPushedTabRef = useRef(activeTab);
  lastPushedTabRef.current = activeTab;
  const handleTabChange = useCallback(
    (value: string) => {
      if (lastPushedTabRef.current === value) return;
      lastPushedTabRef.current = value as TabValue;
      setSearchParams({ tab: value }, { replace: true });
    },
    [setSearchParams]
  );

  // Auth gate
  useEffect(() => {
    if (!sessionChecked || isLoading) return;
    if (!user) {
      navigate('/login?redirect=/letters', { replace: true });
    }
  }, [user, isLoading, sessionChecked, navigate]);

  // Loading state
  if (!sessionChecked || isLoading) {
    return <ClarityPageLoader />;
  }

  // Auth redirect handled by effect
  if (!user) return null;

  const handleCreate = async (visibility: ContentVisibility) => {
    setCreating(true);
    try {
      const doc = await docsService.createDoc(visibility);
      navigate(`/letters/drafts/${doc.id}`);
    } catch {
      toast.error(t`Couldn't create draft.`);
      setCreating(false);
    }
  };

  const inboxLabel = unreadCount > 0 ? t`Inbox (${unreadCount})` : t`Inbox`;
  const inboxAriaLabel = unreadCount > 0 ? t`Inbox, ${unreadCount} unread` : t`Inbox`;

  return (
    <main aria-label={t`Clarity Letters`} className="min-h-screen">
      {/* P1512 founder round 3: the title row spans the shared frame, so New Draft sits where every
          page's primary action sits; only the list below is capped (a list of short rows reads as
          stretched at full width, and Results stays next to its letter). */}
      <PageFrame size="reading">
        {/* P725: persistent "New Draft" CTA — visible on all three tabs, not gated by activeTab. */}
        <PageHeader
          title={t`Clarity Letters`}
          actions={
            <Popover>
              <PopoverTrigger asChild>
                <Button aria-label={t`New Draft`} className="h-10">
                  <Plus className="w-4 h-4" />
                  <span className="hidden sm:inline"><Trans>New Draft</Trans></span>
                  <span className="sm:hidden"><Trans>New</Trans></span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-2">
                <button
                  onClick={() => handleCreate('private')}
                  disabled={creating}
                  className="w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-accent transition-colors text-left"
                >
                  <Lock className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  <div>
                    <div className="font-medium"><Trans>Private Draft</Trans></div>
                    <div className="text-xs text-muted-foreground"><Trans>Only people you share with can see this</Trans></div>
                  </div>
                </button>
                <button
                  onClick={() => handleCreate('public')}
                  disabled={creating}
                  className="w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm hover:bg-accent transition-colors text-left"
                >
                  <Globe className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  <div>
                    <div className="font-medium"><Trans>Public Draft</Trans></div>
                    <div className="text-xs text-muted-foreground"><Trans>Visible on your profile</Trans></div>
                  </div>
                </button>
              </PopoverContent>
            </Popover>
          }
        />

        <Tabs value={activeTab} onValueChange={handleTabChange} className="max-w-3xl">
          <div className="sticky top-0 z-10 bg-background">
            {/* P770: tab order Inbox → Drafts → Published. */}
            <TabsList className="w-auto justify-start border-b rounded-none h-auto p-0">
              <TabsTrigger
                value="inbox"
                aria-label={inboxAriaLabel}
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none px-4 py-3"
              >
                {inboxLabel}
              </TabsTrigger>
              <TabsTrigger
                value="drafts"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none px-4 py-3"
              >
                <Trans>Drafts</Trans>
              </TabsTrigger>
              <TabsTrigger
                value="sent"
                className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:text-blue-600 data-[state=active]:shadow-none px-4 py-3"
              >
                <Trans>Published</Trans>
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="inbox" className="mt-4">
            <InboxTab userId={user.id} openInvite={openInvite} />
          </TabsContent>

          <TabsContent value="sent" className="mt-4">
            <SentTab userId={user.id} />
          </TabsContent>

          <TabsContent value="drafts" className="mt-4">
            <DraftsTab userId={user.id} />
          </TabsContent>
        </Tabs>
      </PageFrame>
    </main>
  );
}
