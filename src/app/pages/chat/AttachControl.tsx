/**
 * @file AttachControl.tsx
 * @description P1813: the composer's paperclip. With photos on offer it opens one small menu with two groups: "From your phone or
 * computer" (Photo) and "From Clarity Pledge" (the existing attach dialog for a point, story or canvas). Without photos (a
 * thread, a mirror) there is nothing to choose between, so the paperclip opens the attach dialog directly, as it always did.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { PhotoStager } from './use-photo-stager';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FileText, ImagePlus, Paperclip } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER, ROUND } from './chat-kit';

const ROW = 'flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[15px] text-foreground';

function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="py-1">
      <p id={id} className="px-3 pb-1 pt-1 text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

interface Props {
  onAttach?: () => void;
  /** Present where photos can be sent: the picked files go to its `add`. */
  photos?: Pick<PhotoStager, 'add'>;
}

export function AttachControl({ onAttach, photos }: Props) {
  useLanguage();
  const onPhotos = photos?.add;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  if (!onPhotos) {
    return (
      <button type="button" aria-label={t`Attach`} title={t`Attach`} onClick={onAttach} className={cn(ROUND, 'text-muted-foreground', HOVER, FOCUS_RING)}>
        <Paperclip className="h-5 w-5" aria-hidden="true" />
      </button>
    );
  }

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const items = () => Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  return (
    <div
      ref={wrap}
      className="relative"
      role="presentation"
      onKeyDown={(e) => {
        if (!open) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const list = items();
          const at = list.indexOf(document.activeElement as HTMLElement);
          list[(at + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
        }
      }}
    >
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        tabIndex={-1}
        data-testid="photo-input"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) onPhotos(picked);
        }}
      />
      <button
        ref={trigger}
        type="button"
        aria-label={t`Attach`}
        title={t`Attach`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(ROUND, 'text-muted-foreground', HOVER, FOCUS_RING)}
      >
        <Paperclip className="h-5 w-5" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" aria-label={t`Attach`} data-testid="attach-menu" className="absolute bottom-full left-0 z-30 mb-2 w-72 rounded-2xl border bg-background p-1 shadow-lg">
          <Group label={t`From your phone or computer`}>
            <button
              type="button"
              role="menuitem"
              className={cn(ROW, HOVER, FOCUS_RING)}
              onClick={() => {
                setOpen(false);
                input.current?.click();
              }}
            >
              <ImagePlus className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Trans>Photo</Trans>
            </button>
          </Group>
          <Group label={t`From ClarityPledge`}>
            <button
              type="button"
              role="menuitem"
              className={cn(ROW, HOVER, FOCUS_RING)}
              onClick={() => {
                setOpen(false);
                onAttach?.();
              }}
            >
              <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <Trans>Point, story or canvas</Trans>
            </button>
          </Group>
        </div>
      )}
    </div>
  );
}
