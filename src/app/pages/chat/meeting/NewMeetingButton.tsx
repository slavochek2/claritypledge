/**
 * @file NewMeetingButton.tsx
 * @description P1852 D1: the labelled Meeting button, last in the Chats header. It only asks for the dialog; ChatList owns
 * the one NewMeetingDialog that this button and the empty screen's New meeting both open.
 */
import { useLanguage } from '@/i18n/use-language';
import type { Ref } from 'react';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';
import { FOCUS_RING } from '../chat-kit';
import { VideoPlusIcon } from './meeting-icons';
import { MEETING_COPY } from './meeting-copy';

const SHAPE = 'inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium';

/** `outlined`: the empty screen's New meeting is the one filled button there (P955). */
export function NewMeetingButton({ ref, outlined, onClick }: { ref?: Ref<HTMLButtonElement>; outlined: boolean; onClick: () => void }) {
  useLanguage();
  return (
    <button
      ref={ref}
      type="button"
      data-variant={outlined ? undefined : 'primary'}
      aria-haspopup="dialog"
      onClick={onClick}
      className={cn(outlined ? cn('border', SECONDARY_PILL_COLOURS) : buttonVariants(), SHAPE, FOCUS_RING)}
    >
      <VideoPlusIcon className="size-4 shrink-0" />
      {MEETING_COPY.meeting}
    </button>
  );
}
