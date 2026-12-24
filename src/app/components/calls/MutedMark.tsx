/**
 * @file MutedMark.tsx
 * @description The small "muted" mark on a person's picture in a call.
 */
import { MicOff } from 'lucide-react';
import { useDrawn } from './room/hidden-controls-context';

/** `own`: it is yours, so it need not stand at the top while a phone's controls are hidden (P1909). */
export function MutedMark({ label, own = false }: { label: string; own?: boolean }) {
  useDrawn('ownMuted', own);
  return <span data-testid="call-tile-muted" role="img" aria-label={label} title={label} className="shrink-0 rounded-md bg-black/55 p-1 text-white"><MicOff size={12} aria-hidden="true" /></span>;
}
