/**
 * @file mock-screens.tsx
 * @description P1748 placement mockups: the screens a frame shows after the entry is pressed. Mock only, no network.
 * The meeting menu (Start now / For later), the meeting with its "ready" card, and the link-for-later dialog.
 * [FOUNDER DECISION: every label here is an agent-proposed placeholder.]
 */
import { useState } from 'react';
import { Copy, Link2, MessageSquarePlus, Mic, PhoneOff, UserPlus, Video, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '@/app/pages/chat/chat-kit';

export const MOCK_LINK = 'claritypledge.com/m/abc-defg-hij';

const MENU_ROW = cn('flex min-h-12 w-full items-center gap-3 px-4 text-left text-[15px] text-foreground', HOVER, FOCUS_RING);

/** The two ways to make a meeting, as a small menu under whatever opened it; with onMessage, New message comes first (option C). */
export function MeetingMenu({ onNow, onLater, onClose, onMessage }: { onNow: () => void; onLater: () => void; onClose: () => void; onMessage?: () => void }) {
  return (
    <>
      <button type="button" aria-label="Close menu" className="absolute inset-0 z-10 cursor-default" onClick={onClose} />
      <div role="menu" className="absolute right-3 top-16 z-20 w-64 overflow-hidden rounded-xl border bg-background py-1 shadow-lg">
        {onMessage && (
          <button type="button" role="menuitem" className={MENU_ROW} onClick={onMessage}>
            <MessageSquarePlus className="h-5 w-5 text-blue-700" aria-hidden="true" />
            New message
          </button>
        )}
        <button type="button" role="menuitem" className={MENU_ROW} onClick={onNow}>
          <Video className="h-5 w-5 text-blue-700" aria-hidden="true" />
          Start a meeting now
        </button>
        <button type="button" role="menuitem" className={MENU_ROW} onClick={onLater}>
          <Link2 className="h-5 w-5 text-blue-700" aria-hidden="true" />
          Get a link for later
        </button>
      </div>
    </>
  );
}

function CopyRow() {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2.5">
      <span className="truncate text-sm">{MOCK_LINK}</span>
      <button type="button" aria-label="Copy link" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-700', HOVER, FOCUS_RING)}>
        <Copy className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** The call, just started, with the closable "ready" card (P1748's founder-requested card). */
export function MeetingReady({ onLeave }: { onLeave: () => void }) {
  const [cardOpen, setCardOpen] = useState(true);
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-zinc-900 text-white">
      <div className="flex items-center justify-between px-4 pt-4 text-sm text-zinc-300">
        <span>Meeting · 0:12</span>
        <span>1 in call</span>
      </div>
      <div className="m-3 flex flex-1 items-center justify-center rounded-2xl bg-zinc-800">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-blue-600 text-2xl font-semibold">Y</span>
      </div>
      {cardOpen && (
      <div className="absolute inset-x-3 bottom-24 rounded-2xl bg-background p-4 text-foreground shadow-xl">
        <div className="flex items-start justify-between">
          <p className="text-base font-semibold">Your meeting's ready</p>
          <button type="button" aria-label="Close" onClick={() => setCardOpen(false)} className={cn('-mr-2 -mt-2 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <button type="button" className={cn('mt-2 inline-flex min-h-11 items-center gap-2 rounded-full bg-blue-600 px-4 text-sm font-medium text-white', FOCUS_RING)}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite by email
        </button>
        <p className="mt-3 text-sm text-muted-foreground">Or share this link. People who open it wait until you let them in.</p>
        <div className="mt-2"><CopyRow /></div>
      </div>
      )}
      <div className="flex items-center justify-center gap-3 pb-5">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-700"><Mic className="h-5 w-5" aria-hidden="true" /></span>
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-700"><Video className="h-5 w-5" aria-hidden="true" /></span>
        <button type="button" aria-label="Leave" onClick={onLeave} className={cn('flex h-12 w-16 items-center justify-center rounded-full bg-red-600', FOCUS_RING)}>
          <PhoneOff className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** "Get a link for later": the link, and where the meeting will live. */
export function LinkForLater({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-30 flex items-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="link-later-title" className="w-full rounded-2xl bg-background p-5 text-foreground shadow-xl">
        <div className="flex items-start justify-between">
          <p id="link-later-title" className="text-lg font-semibold">Your meeting link</p>
          <button type="button" aria-label="Close" onClick={onClose} className={cn('-mr-2 -mt-2 flex h-10 w-10 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">Send it to the people you want to meet. The meeting is also in your chats, so you can start it from there.</p>
        <div className="mt-3"><CopyRow /></div>
        <button type="button" className={cn('mt-3 inline-flex min-h-11 items-center gap-2 rounded-full border border-blue-600 bg-blue-50 px-4 text-sm font-medium text-blue-700', FOCUS_RING)}>
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Invite by email
        </button>
      </div>
    </div>
  );
}
