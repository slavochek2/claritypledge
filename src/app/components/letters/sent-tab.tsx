/**
 * @file sent-tab.tsx
 * @description P664: Sent tab redesign — Drafts-consistent card pattern.
 * Cards collapsed by default with Notion-style ▶/▼ expand toggle.
 * Actions behind ⋯ dropdown (Preview letter, Add recipient(s), Copy public link).
 * InlineVisibilityIcon before title, matching Drafts tab.
 * Replaces AddRecipientButton (bare input) with LetterReceiverModal in add-recipient mode.
 * Replaces PublicLinkRow with "Copy public link" in ⋯ menu.
 */

import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { countResponses } from '@/app/components/shared/count-labels';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { MoreHorizontal, ChevronRight, ChevronDown, Mail, Link2, Eye } from 'lucide-react';
import {
  getAllSentLetters,
  getDeliveriesForLetters,
  deleteLetter,
} from '@/app/data/letters-service';
import { formatTimeAgo } from '@/app/utils/format-time';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { InlineVisibilityIcon } from '@/app/components/shared/visibility-badge';
import { LetterReceiverModal } from './letter-receiver-modal';
import { toast } from 'sonner';
import { LetterListSkeleton } from './letter-list-skeleton';
import { SectionWait } from '@/components/ui/section-wait';
import type { ClarityLetter, LetterDelivery } from '@/app/types';
import { profilePath } from '@/lib/profile-path';

// ============================================================================
// TYPES
// ============================================================================

type SentLetterWithMeta = ClarityLetter & {
  doc_title: string;
};

interface LetterCardData {
  letter: SentLetterWithMeta;
  deliveries: LetterDelivery[];
}

interface SentTabProps {
  userId: string;
}

// ============================================================================
// STATUS HELPERS
// ============================================================================

function getStatusLabel(status: LetterDelivery['status']): string {
  switch (status) {
    case 'sent': return t`Invited`;
    case 'opened': return t`Opened`;
    case 'in_progress': return t`In progress`;
    case 'completed': return t`Completed`;
    default: return status;
  }
}

// ============================================================================
// RECIPIENT ROW — expanded view
// ============================================================================

function RecipientRow({ delivery, letterId }: { delivery: LetterDelivery; letterId: string }) {
  useLanguage();
  const navigate = useNavigate();
  const displayName = delivery.receiver_name || delivery.receiver_email || t`Anonymous`;
  // Recipient (has email) = envelope icon; link respondent (no email) = link icon
  const Icon = delivery.receiver_email ? Mail : Link2;
  const statusLabel = getStatusLabel(delivery.status);
  const showProgress = delivery.status === 'in_progress'
    && delivery.steps_completed !== undefined
    && delivery.total_steps !== undefined
    && delivery.steps_completed > 0;
  const hasResults =
    delivery.status === 'completed' ||
    (delivery.status === 'in_progress' &&
      delivery.steps_completed !== undefined &&
      delivery.steps_completed > 0);

  const handleClick = () => navigate(`/letter/${letterId}/results?delivery=${delivery.id}`);

  return (
    <div
      className={`flex items-center gap-2 py-1.5 px-3 text-sm${hasResults ? ' cursor-pointer hover:bg-accent/30 transition-colors' : ''}`}
      {...(hasResults ? {
        role: 'button' as const,
        tabIndex: 0,
        onClick: handleClick,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') handleClick(); },
      } : {})}
    >
      <Icon className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
      {delivery.receiver_slug ? (
        // P725: link registered recipient to their profile. Defensive null check kept:
        // RPC type is string|null even though DB enforces NOT NULL (P736).
        <Link
          to={profilePath(delivery.receiver_slug)}
          onClick={(e) => e.stopPropagation()}
          className="text-foreground hover:underline truncate max-w-[24ch] sm:max-w-[40ch] min-h-10 inline-flex items-center"
          title={displayName}
        >
          {displayName}
        </Link>
      ) : (
        <span className="text-foreground truncate max-w-[24ch] sm:max-w-[40ch]" title={displayName}>{displayName}</span>
      )}
      <span aria-hidden="true" className="text-muted-foreground">·</span>
      <span className="text-muted-foreground">{statusLabel}</span>
      {showProgress && (
        <span className="text-muted-foreground">
          · <Trans>{Math.min(delivery.steps_completed, delivery.total_steps)} of {delivery.total_steps} steps</Trans>
        </span>
      )}
      {hasResults && (
        <Button
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            handleClick();
          }}
          className="hidden sm:inline-flex ml-auto min-h-11"
        >
          <Eye className="w-4 h-4 mr-1" />
          <Trans>Results</Trans>
        </Button>
      )}
    </div>
  );
}

// ============================================================================
// LETTER CARD
// ============================================================================

function LetterCard({
  data,
  onRefresh,
}: {
  data: LetterCardData;
  onRefresh: () => void;
}) {
  useLanguage();
  const { letter, deliveries } = data;
  const navigate = useNavigate();
  const [isExpanded, setIsExpanded] = useState(false);
  const [addRecipientOpen, setAddRecipientOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);

  const isPublic = letter.mode === 'one-to-many';
  const sealedDate = letter.sealed_at ? formatTimeAgo(letter.sealed_at) : t`Unknown`;

  // Split deliveries: recipients (have email) vs respondents (no email, from public link)
  const recipients = deliveries.filter((d) => d.receiver_email);
  const respondents = deliveries.filter((d) => !d.receiver_email);
  const completedCount = deliveries.filter((d) => d.status === 'completed').length;
  const totalCount = recipients.length; // total invited recipients

  const summaryParts: string[] = [];
  // P725: "Public link letter" indicator for one-to-many letters — visible without expanding,
  // and serves as the placeholder when there are no specific recipients yet.
  if (isPublic) {
    summaryParts.push(t`Public link letter`);
  }
  summaryParts.push(t`Sealed ${sealedDate}`);
  if (recipients.length > 0) {
    summaryParts.push(t`${completedCount} of ${totalCount} recipients completed`);
  }
  if (isPublic && respondents.length > 0) {
    summaryParts.push(countResponses(respondents.length));
  }
  const summary = summaryParts.join(' · ');

  const visibilityProp = isPublic ? 'public' as const : 'private' as const;

  const handleCopyPublicLink = async () => {
    const publicUrl = `${window.location.origin}/letter/${letter.id}`;
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success(t`Link copied to clipboard`);
    } catch {
      toast.error(t`Failed to copy link`);
    }
  };

  const handlePreview = () => {
    window.open(`/letter/${letter.source_doc_id}/preview`, '_blank', 'noopener,noreferrer');
  };

  const handleDelete = async () => {
    setDeletePending(true);
    try {
      await deleteLetter(letter.id);
      toast.success(t`Letter deleted.`);
      setDeleteDialogOpen(false);
      onRefresh();
    } catch (err) {
      if (err instanceof Error && err.message === 'DELIVERIES_EXIST') {
        toast.error(t`Can't delete — letter has been shared.`);
      } else {
        toast.error(t`Couldn't delete letter.`);
      }
    } finally {
      setDeletePending(false);
    }
  };

  const handleToggle = () => {
    setIsExpanded((prev) => !prev);
  };

  return (
    <>
      <div
        className={`rounded-lg border border-l-4 border-l-slate-300 overflow-hidden ${isPublic ? 'bg-card' : 'bg-muted/60'}`}
      >
        {/* Card header — click area toggles expand */}
        <div
          className="px-3 py-3 cursor-pointer hover:bg-accent/30 transition-colors"
          onClick={handleToggle}
          role="presentation"
        >
          <div className="flex items-start gap-2">
            {/* Expand/collapse toggle */}
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? t`Collapse` : t`Expand`}
              onClick={(e) => { e.stopPropagation(); handleToggle(); }}
              className="mt-0.5 flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors min-h-[20px] min-w-[20px] flex items-center justify-center"
            >
              {isExpanded
                ? <ChevronDown className="w-3.5 h-3.5" />
                : <ChevronRight className="w-3.5 h-3.5" />}
            </button>

            {/* Title + summary */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <InlineVisibilityIcon visibility={visibilityProp} />
                <span className="text-sm font-medium text-foreground line-clamp-2">
                  {letter.doc_title}
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 ml-0.5">
                {summary}
              </p>
            </div>

            {/* Actions — stop propagation so they don't toggle expand */}
            {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
            <div className="flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
              {/* P700: Open overview — desktop only */}
              <Button
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/letter/${letter.id}/overview`);
                }}
                className="hidden sm:inline-flex min-h-11"
              >
                <Trans>Open overview</Trans>
              </Button>
              {/* ⋯ dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 min-h-11"
                    aria-label={t`Actions for ${letter.doc_title}`}
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {/* P700: Open overview — top item (mobile primary action) */}
                  <DropdownMenuItem
                    className="sm:hidden"
                    onSelect={() => navigate(`/letter/${letter.id}/overview`)}
                  >
                    <Trans>Open overview</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={handlePreview}>
                    <Trans>Preview letter</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setAddRecipientOpen(true)}>
                    <Trans>Add recipient(s)</Trans>
                  </DropdownMenuItem>
                  {isPublic && (
                    <DropdownMenuItem onClick={handleCopyPublicLink}>
                      <Trans>Copy public link</Trans>
                    </DropdownMenuItem>
                  )}
                  <hr className="my-1 border-border" />
                  {deliveries.length > 0 ? (
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            <DropdownMenuItem disabled>
                              <Trans>Delete letter</Trans>
                            </DropdownMenuItem>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent><Trans>Can't delete — letter has been shared.</Trans></TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ) : (
                    <DropdownMenuItem
                      className="text-destructive"
                      onSelect={() => setDeleteDialogOpen(true)}
                    >
                      <Trans>Delete letter</Trans>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>

        {/* Expanded recipient rows */}
        {isExpanded && (
          <div className="border-t border-border/50 pb-2">
            <div className="mx-3 my-2 border-t border-dashed border-border/40" />
            {recipients.length > 0 ? (
              recipients.map((d) => (
                <RecipientRow key={d.id} delivery={d} letterId={letter.id} />
              ))
            ) : (
              <p className="text-xs text-muted-foreground px-3 py-1"><Trans>No recipients yet.</Trans></p>
            )}
            {/* Respondents section for public letters */}
            {isPublic && respondents.length > 0 && (
              <>
                <div className="mx-3 my-1 border-t border-dashed border-border/40" />
                {respondents.map((d) => (
                  <RecipientRow key={d.id} delivery={d} letterId={letter.id} />
                ))}
              </>
            )}
          </div>
        )}
      </div>

      {/* Add recipient modal */}
      <LetterReceiverModal
        mode="add-recipient"
        open={addRecipientOpen}
        onOpenChange={setAddRecipientOpen}
        letterId={letter.id}
        onRecipientAdded={() => {
          setAddRecipientOpen(false);
          onRefresh();
        }}
      />

      {/* Delete confirmation dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent hideCloseButton>
          <DialogHeader>
            <DialogTitle><Trans>Delete letter?</Trans></DialogTitle>
            <DialogDescription>
              <Trans>This will remove the published letter and its public link permanently.</Trans>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteDialogOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button variant="destructive" disabled={deletePending} onClick={handleDelete}>
              <Trans>Delete</Trans>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function SentTab({ userId }: SentTabProps) {
  useLanguage();
  const [cards, setCards] = useState<LetterCardData[]>([]);
  const [fetchState, setFetchState] = useState<'loading' | 'done' | 'error'>('loading');
  const allTerminalRef = useRef(false);
  // P1586: Retry (and the poll) re-read while an earlier read may still be out; only the latest read
  // may write, answer or error. Unmount (and a user change) also supersede the read in flight.
  const latestRead = useRef(0);

  const fetchData = useCallback(async () => {
    const read = ++latestRead.current;
    try {
      const letters = await getAllSentLetters(userId);
      if (read !== latestRead.current) return;
      if (letters.length === 0) {
        setCards([]);
        setFetchState('done');
        return;
      }
      const deliveriesByLetter = await getDeliveriesForLetters(letters.map((l) => l.id));
      if (read !== latestRead.current) return;
      setCards(letters.map((letter) => ({ letter, deliveries: deliveriesByLetter[letter.id] ?? [] })));
      setFetchState('done');
    } catch {
      if (read !== latestRead.current) return;
      toast.error(t`Failed to load sent letters`);
      setFetchState('error');
    }
  }, [userId]);

  useEffect(() => {
    allTerminalRef.current =
      cards.length > 0 &&
      cards.every((c) => c.deliveries.every((d) => d.status === 'completed'));
  }, [cards]);

  useEffect(() => {
    fetchData();
    let interval: ReturnType<typeof setInterval> = setInterval(() => {
      if (!allTerminalRef.current) fetchData();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchData();
        clearInterval(interval);
        interval = setInterval(() => {
          if (!allTerminalRef.current) fetchData();
        }, 15_000);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      latestRead.current += 1;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchData]);

  if (fetchState === 'loading') return <SectionWait onRetry={fetchData}><LetterListSkeleton /></SectionWait>;

  if (fetchState === 'error') {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center gap-3">
        <p className="text-sm text-muted-foreground"><Trans>Something went wrong loading your sent letters.</Trans></p>
        <Button variant="outline" size="sm" onClick={fetchData}>
          <Trans>Retry</Trans>
        </Button>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
        <p className="text-sm text-muted-foreground">
          <Trans>No published letters yet.</Trans>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {cards.map((card) => (
        <LetterCard key={card.letter.id} data={card} onRefresh={fetchData} />
      ))}
    </div>
  );
}
