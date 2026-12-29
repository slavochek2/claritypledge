/**
 * @file GroupTitle.tsx
 * @description P1952: a group or meeting chat's title. The icon, the name and the member count are one button that
 * opens Members. The count is absent until known, and whenever the last read of it failed.
 */
import { useLanguage } from '@/i18n/use-language';
import type { RefObject } from 'react';
import { t } from '@lingui/core/macro';
import { cn } from '@/lib/utils';
import { ChannelMark, FOCUS_RING, HOVER } from '../chat-kit';
import { useMeetingInfo } from '../meeting/use-meeting-info';
import { GROUP_COPY } from './group-copy';

export function GroupTitle({ conversationId, title, onOpen, buttonRef }: { conversationId: string; title?: string | null; onOpen: () => void; buttonRef: RefObject<HTMLButtonElement | null> }) {
  useLanguage();
  const { info, failed } = useMeetingInfo(conversationId);
  const members = !failed && info ? info.members : null;
  return (
    <h1 className="flex min-w-0">
      <button ref={buttonRef} type="button" onClick={onOpen} data-testid="group-title" className={cn('inline-flex min-h-11 min-w-0 max-w-full items-center gap-2.5 rounded-lg text-left max-[359px]:gap-1', HOVER, FOCUS_RING)}>
        {/* On the narrowest phones the icon and the gap give width to the count, so the line is never cut. */}
        <ChannelMark kind="circle" size="sm" className="max-[359px]:h-6 max-[359px]:w-6" />
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold leading-tight text-foreground sm:text-base sm:leading-normal">{title?.trim() || t`Meeting`}</span>
          {members !== null && <span className="block truncate text-xs font-normal text-muted-foreground">{GROUP_COPY.memberLine(members)}</span>}
        </span>
      </button>
    </h1>
  );
}
