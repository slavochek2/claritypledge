/**
 * @file artifact-row-actions.tsx
 * @description P1545 third pass: the controls on an Artifacts row's title line, and the dialogs they open.
 *
 * The whole row opens the item (artifact-row.tsx); these controls sit above that overlay, right-aligned and vertically
 * centred, and never trigger it. "…" always starts with Open (rows with a "…" have another visible action). Every action is quiet blue TEXT (no fill, no border), so the title stays the strongest thing on the row. Every row of a kind lists the same "…" items.
 *
 *   draft            Prepare letter · … (Delete draft)
 *   sent             + Add recipient · … (Copy link when public, Preview, Delete letter)
 *   received         Open
 *   own canvas       Share · … (Open draft and Discard draft while a draft is open, Copy link)
 *   own canvas in Drafts (an open draft)   Open · … (Discard draft)
 *   shared canvas    Open
 *
 * A control that is not possible right now stays focusable and clickable (aria-disabled, muted): hover or focus shows
 * its reason as a tooltip, a tap shows it as a toast. Nothing about it is written on the row.
 *
 * Handlers and guards are the old row menu's (docs-service deleteDoc, letters-service deleteLetter); Add recipient opens
 * the overview's own dialog; Share opens the canvas page's own share panel (CanvasShareControl).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/app/components/shared/confirm-dialog';
import { MobileTooltip } from '@/app/components/shared/mobile-tooltip';
import { CanvasShareControl } from '@/app/components/canvas/canvas-share-control';
import { LetterReceiverModal } from '@/app/components/letters/letter-receiver-modal';
import { CARD_FOCUS_RING } from '@/app/components/shared/card-action-classes';
import { docsService } from '@/app/data/docs-service';
import { deleteLetter } from '@/app/data/letters-service';
import { canvasPath } from '@/lib/canvas-boxes';
import { canvasCopyAddress } from '@/lib/canvas-copy-address';
import { canvasService } from '@/app/data/canvas-service';
import { DiscardDraftDialog } from './discard-draft-dialog';
import { useCanvasDraftMenu } from './use-canvas-draft-menu';
import type { ArtifactRow } from './artifacts-view-model';

/** The row action: quiet blue text, 40px tap target (negative margin keeps the row tight). */
const PRIMARY_CLASS =
  `inline-flex h-10 shrink-0 items-center gap-1 whitespace-nowrap -my-1 rounded-md px-2.5 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 ${CARD_FOCUS_RING}`;
/** Not possible right now: muted, but still focusable and clickable (it answers with its reason). */
const MUTED_CLASS =
  `inline-flex h-10 shrink-0 items-center gap-1 whitespace-nowrap -my-1 rounded-md px-2.5 text-sm font-medium text-slate-400 ${CARD_FOCUS_RING}`;
const ICON_CLASS =
  `-my-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${CARD_FOCUS_RING}`;

interface MenuItem {
  id: string;
  label: string;
  /** Not possible right now: the item answers with this instead of acting. */
  disabledReason?: string;
  danger?: boolean;
  run: () => void;
}

interface Props {
  row: ArtifactRow;
  userSlug: string | null;
  /** Called after anything that changes the list (delete, add recipient, share change). */
  onChanged: () => void;
  /** Open pressed: the page clears the row's dot, as a click on the row does. */
  onOpen?: () => void;
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(t`Link copied to clipboard`);
  } catch {
    toast.error(t`Failed to copy link`);
  }
}

/** One "…" item; a not-possible item stays selectable and answers with its reason. */
function renderMenuItem(m: MenuItem) {
  return (
    <DropdownMenuItem
      key={m.id}
      aria-disabled={m.disabledReason ? 'true' : undefined}
      onSelect={() => (m.disabledReason ? toast(m.disabledReason) : m.run())}
      className={`min-h-10 flex-col items-start justify-center gap-0.5 ${
        m.disabledReason ? 'opacity-60' : m.danger ? 'text-destructive focus:text-destructive' : ''
      }`}
    >
      <span>{m.label}</span>
      {m.disabledReason && <span className="max-w-[16rem] whitespace-normal text-xs text-muted-foreground">{m.disabledReason}</span>}
    </DropdownMenuItem>
  );
}

/** A canvas row's name, page address, and whether anyone else can open it yet. */
function canvasFacts(ref: ArtifactRow['ref'], userSlug: string | null) {
  const canvasName = ref.canvasName;
  const canvasLink = canvasName && userSlug ? `${window.location.origin}${canvasPath(userSlug, canvasName)}` : null;
  const canvasShared = !!ref.hasAudience || ref.generalAccess === 'link';
  return { canvasName, canvasLink, canvasShared };
}

/** Open, as the row's one visible action (received letters, shared canvases). */
function OpenAction({ href, label, onOpen }: { href?: string | null; label: string; onOpen?: () => void }) {
  const navigate = useNavigate();
  if (!href) return null;
  return (
    <button type="button" aria-label={label} className={PRIMARY_CLASS} onClick={() => { onOpen?.(); navigate(href); }}>
      <Trans>Open</Trans>
    </button>
  );
}

/** Open, first in "…", for anyone who doesn't think to click the row itself. */
function OpenMenuItem({ href, onOpen, state }: { href?: string | null; onOpen?: () => void; state?: unknown }) {
  const navigate = useNavigate();
  if (!href) return null;
  return (
    <DropdownMenuItem className="min-h-10" onSelect={() => { onOpen?.(); navigate(href, { state }); }}>
      <span><Trans>Open</Trans></span>
    </DropdownMenuItem>
  );
}

/** Same hand-off as the title link: the overview needs who was new before onOpen clears it. */
function openState(row: Props['row']) {
  return row.state === 'sent' ? { newDeliveryIds: row.ref.newDeliveryIds ?? [] } : undefined;
}

/** A line above the delete item, when anything (Open or a regular item) sits above it. */
function needsSeparator(dangerCount: number, regularCount: number, hasOpen: boolean): boolean {
  return dangerCount > 0 && (regularCount > 0 || hasOpen);
}

/** The row's "…" menu: Open first, then the regular items, then the delete item under a line. Nothing when empty. */
function RowMenu({ row, menu, onOpen }: { row: ArtifactRow; menu: MenuItem[]; onOpen?: () => void }) {
  useLanguage();
  if (menu.length === 0) return null;
  const regular = menu.filter(m => !m.danger);
  const danger = menu.filter(m => m.danger);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={t`Actions for ${row.title}`} className={ICON_CLASS}>
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="bottom" sideOffset={4} className="min-w-[12rem]">
        {/* Open first, for anyone who doesn't think to click the row itself. */}
        <OpenMenuItem href={row.href} onOpen={onOpen} state={openState(row)} />
        {regular.map(renderMenuItem)}
        {needsSeparator(danger.length, regular.length, Boolean(row.href)) && <DropdownMenuSeparator />}
        {danger.map(renderMenuItem)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Share on an own canvas row: the canvas page's own share panel, anchored to this button (its own trigger stays hidden). */
function CanvasShareAction({ label, title, canvasName, canvasLink, shared, generalAccess, onChanged }: {
  label: string;
  /** W8: the row's shown title (the owner's rename, else the name's title) */
  title: string;
  canvasName: string | null | undefined;
  canvasLink: string | null;
  shared: boolean;
  generalAccess: ArtifactRow['ref']['generalAccess'];
  onChanged: () => void;
}) {
  const [shareSignal, setShareSignal] = useState(0);
  return (
    <div className="relative">
      <button type="button" aria-label={label} className={PRIMARY_CLASS} onClick={() => setShareSignal(n => n + 1)}>
        <Trans>Share</Trans>
      </button>
      {canvasName && canvasLink && (
        // pointer-events-none: this box only anchors the panel under the button; it must never take clicks.
        <div className="pointer-events-none absolute left-0 top-0">
          <CanvasShareControl
            name={canvasName}
            displayTitle={title}
            visibility={shared ? 'shared' : 'private'}
            generalAccess={generalAccess ?? 'restricted'}
            entries={null}
            link={canvasLink}
            onChanged={onChanged}
            hideTrigger
            openSignal={shareSignal}
          />
        </div>
      )}
    </div>
  );
}

export function ArtifactRowActions({ row, userSlug, onChanged, onOpen }: Props) {
  useLanguage();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<'draft' | 'letter' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const draftMenu = useCanvasDraftMenu(row, userSlug, onChanged);

  const name = (label: string) => `${label}: ${row.title}`;
  const { ref } = row;

  const handleDeleteDraft = async () => {
    if (!ref.docId) return;
    setDeleting(true);
    try {
      await docsService.deleteDoc(ref.docId);
      toast.success(t`Draft deleted`);
      setConfirm(null);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message === 'SEALED_LETTERS_EXIST'
        ? t`Can't delete — letters were sent from this draft.`
        : t`Couldn't delete draft.`);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteLetter = async () => {
    if (!ref.letterId) return;
    setDeleting(true);
    try {
      await deleteLetter(ref.letterId);
      toast.success(t`Letter deleted.`);
      setConfirm(null);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error && err.message === 'DELIVERIES_EXIST'
        ? t`Can't delete — letter has been shared.`
        : t`Couldn't delete letter.`);
    } finally {
      setDeleting(false);
    }
  };

  const { canvasName, canvasLink, canvasShared } = canvasFacts(ref, userSlug);
  /** A canvas open to anyone with the link needs the CURRENT token in the address (`#k=`): read it now, as the share panel does. */
  const copyCanvasLink = async () => {
    if (!canvasLink || !canvasName) return;
    try {
      const access = ref.generalAccess ?? 'restricted';
      const token = access === 'link' ? (await canvasService.getAccess(canvasName)).linkToken : null;
      const address = canvasCopyAddress(canvasLink, access, token);
      if (!address) throw new Error('no link token');
      await copy(address);
    } catch {
      toast.error(t`Failed to copy link`);
    }
  };
  const publicLetterLink = ref.letterId ? `${window.location.origin}/letter/${ref.letterId}` : null;

  /** A labelled outline control; with a reason it is muted, aria-disabled, and answers with that reason. */
  // Full labels at every width: "+ Add" and "Prepare" alone did not say what they do (founder, phone UAT).
  const control = (label: string, onClick: () => void, reason?: string): ReactNode => {
    const text = label;
    if (reason) {
      return (
        <MobileTooltip content={reason}>
          <button type="button" aria-disabled="true" aria-label={name(label)} className={MUTED_CLASS} onClick={() => toast(reason)}>
            {text}
          </button>
        </MobileTooltip>
      );
    }
    return (
      <button type="button" aria-label={name(label)} className={PRIMARY_CLASS} onClick={onClick}>
        {text}
      </button>
    );
  };

  let menu: MenuItem[] = [];
  let main: ReactNode = null;

  switch (row.state) {
    case 'draft':
      menu = [{
        id: 'delete-draft',
        label: t`Delete draft`,
        danger: true,
        disabledReason: ref.hasSentLetters ? t`Can't delete — letters were sent from this draft.` : undefined,
        run: () => setConfirm('draft'),
      }];
      main = control(
        t`Prepare letter`,
        () => navigate(`/letter/${ref.docId}/compose`),
        (ref.storyCount ?? 0) === 0 ? t`Add at least one story first.` : undefined,
      );
      break;
    case 'sent':
      menu = [
        ...(ref.isPublicLetter ? [{ id: 'copy-link', label: t`Copy link`, run: () => { if (publicLetterLink) void copy(publicLetterLink); } }] : []),
        {
          id: 'preview',
          label: t`Preview`,
          disabledReason: ref.sourceDocId ? undefined : t`The draft this letter was sealed from is gone.`,
          run: () => { if (ref.sourceDocId) window.open(`/letter/${ref.sourceDocId}/preview`, '_blank', 'noopener,noreferrer'); },
        },
        {
          id: 'delete-letter',
          label: t`Delete letter`,
          danger: true,
          disabledReason: (ref.deliveryCount ?? 0) > 0 ? t`Can't delete — letter has been shared.` : undefined,
          run: () => setConfirm('letter'),
        },
      ];
      main = (
        <button type="button" aria-label={name(t`Add recipient`)} className={PRIMARY_CLASS} onClick={() => setAddOpen(true)}>
          <span aria-hidden="true">+</span>
          <span><Trans>Add recipient</Trans></span>
        </button>
      );
      break;
    case 'received-letter':
    case 'received-canvas':
      // Nothing else to do here: a quiet Open, in the same place and style as every other row's action.
      main = <OpenAction href={row.href} label={name(t`Open`)} onOpen={onOpen} />;
      break;
    case 'canvas':
      if (row.list === 'canvas-drafts') {
        // W5 Drafts: the row opens the draft in the workspace; "…" can discard it. Nothing to share or link to from here.
        menu = draftMenu.discard;
        main = <OpenAction href={row.href} label={name(t`Open`)} onOpen={onOpen} />;
        break;
      }
      menu = [
        ...draftMenu.open,
        {
          id: 'copy-link',
          label: t`Copy link`,
          disabledReason: canvasShared ? undefined : t`Share this canvas first to get a link.`,
          run: () => { void copyCanvasLink(); },
        },
        ...draftMenu.discard,
      ];
      main = <CanvasShareAction label={name(t`Share`)} title={row.title} canvasName={canvasName} canvasLink={canvasLink} shared={canvasShared} generalAccess={ref.generalAccess} onChanged={onChanged} />;
      break;
  }

  return (
    <>
      {/* Raised above the row's overlay link, so a press here never opens the item. */}
      <div data-testid="row-actions" className="relative z-10 flex shrink-0 items-center gap-1.5">
        {main}
        <RowMenu row={row} menu={menu} onOpen={onOpen} />
      </div>

      <DiscardDraftDialog dialog={draftMenu.dialog} />
      <ConfirmDialog
        open={confirm === 'draft'}
        onOpenChange={open => { if (!open) setConfirm(null); }}
        title={t`Delete draft`}
        description={t`Are you sure you want to delete “${row.title}”? This cannot be undone.`}
        confirmLabel={deleting ? t`Deleting...` : t`Delete`}
        isLoading={deleting}
        onConfirm={() => void handleDeleteDraft()}
      />
      <ConfirmDialog
        open={confirm === 'letter'}
        onOpenChange={open => { if (!open) setConfirm(null); }}
        title={t`Delete letter?`}
        description={t`This will remove the published letter and its public link permanently.`}
        confirmLabel={t`Delete`}
        isLoading={deleting}
        onConfirm={() => void handleDeleteLetter()}
      />
      {addOpen && ref.letterId && (
        <LetterReceiverModal
          mode="add-recipient"
          open
          onOpenChange={setAddOpen}
          letterId={ref.letterId}
          onRecipientAdded={() => {
            setAddOpen(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}
