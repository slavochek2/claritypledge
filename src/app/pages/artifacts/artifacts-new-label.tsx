/**
 * @file artifacts-new-label.tsx
 * @description P1782: the shared look of "New letter" and "New canvas". They share one row with the tabs and search, so the label
 * is full from 640px, "New" from 360px and only the "+" below that. Each button keeps its full aria-label at every width.
 */
import { Trans } from '@lingui/react/macro';
export const NEW_BUTTON = 'h-10 min-w-10 shrink-0 gap-1.5 px-2.5 sm:px-3';

export function NewLabel({ full }: { full: string }) {
  return (
    <>
      <span className="hidden sm:inline">{full}</span>
      <span className="hidden min-[360px]:inline sm:hidden"><Trans>New</Trans></span>
    </>
  );
}
