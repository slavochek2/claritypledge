/**
 * @file CallMoreMenu.tsx
 * @description P1799 (founder 2026-12-10, as Google Meet): the bottom bar's ⋮ "More options" button, from sm up, whose
 * menu holds Start recording, or Stop recording while one runs. Start opens the Record panel (CallRecordPanel.tsx). On a phone or tablet wide enough to show the
 * button, Record opens the not-available message instead (spec Part 1). With nothing to offer the button is not drawn.
 */
import { useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Circle, EllipsisVertical, Square } from 'lucide-react';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { RoundButton } from './RoundButton';
import { RECORDING_COPY } from './recording-copy';
import { RecordingUnavailableDialog, StopRecordingDialog } from './RecordingDialogs';
import { stopBoth } from './recording-actions';
import { useStopAsking } from './use-stop-asking';
import type { TranscribeAction } from './CallControls';

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
const ITEM = 'flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-white hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none';

export function CallMoreMenu({ recording, transcribe, onRecord }: { recording: CallRecording | undefined; transcribe: TranscribeAction | null; onRecord: () => void }) {
  const [open, setOpen] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [stopping, setStopping] = useStopAsking(recording);
  if (!recording || (!recording.canRecord && !recording.onPhone)) return null;
  const live = recording.snapshot.live !== null;
  const pick = () => {
    setOpen(false);
    // Founder 2026-12-14: while it records the item stops it. Asks first; in the 3 s countdown it cancels at once, as the label does.
    if (live) {
      if (recording.snapshot.mine.kind === 'countdown') void recording.stop();
      else setStopping(true);
    } else if (recording.canRecord) onRecord();
    else setUnavailable(true);
  };
  return (
    <div className="hidden sm:flex" data-testid="call-more-slot">
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        <PopoverPrimitive.Anchor asChild>
          <div>
            <RoundButton
              testId="call-more"
              narrow
              showLabel="sm"
              label={RECORDING_COPY.moreOptions}
              tone={open ? 'active' : 'neutral'}
              menuOpen={open}
              icon={<EllipsisVertical className={ICON} />}
              onClick={() => setOpen((o) => !o)}
            />
          </div>
        </PopoverPrimitive.Anchor>
        {/* Not portalled: drawn inside the call screen, so its focus trap and Escape handling see the menu as its own (as DeviceMenu). */}
        <PopoverPrimitive.Content
          side="top"
          align="end"
          sideOffset={8}
          data-testid="call-more-menu"
          role="menu"
          aria-label={RECORDING_COPY.moreOptions}
          className="z-50 w-64 rounded-xl bg-neutral-800 p-1.5 shadow-xl ring-1 ring-white/10"
        >
          <button type="button" role="menuitem" data-testid="call-more-record" className={ITEM} onClick={pick}>
            {live ? <Square className="h-5 w-5 shrink-0 fill-current text-red-400" aria-hidden="true" /> : <Circle className="h-5 w-5 shrink-0 text-red-400" aria-hidden="true" />}
            {live ? RECORDING_COPY.stopRecording : RECORDING_COPY.record}
          </button>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Root>
      <StopRecordingDialog open={stopping} onOpenChange={setStopping} transcribing={!!transcribe?.on} onStop={(also) => stopBoth(recording, transcribe, also)} />
      <RecordingUnavailableDialog open={unavailable} onOpenChange={setUnavailable} />
    </div>
  );
}
