/**
 * @file use-above-modal.ts
 * @description P1711 D21: the incoming-call card sits above any open dialog, stays pressable, and does not close it.
 * An open modal dialog (Radix) turns pointer events off on the page body, closes itself on a press outside, and pulls
 * focus back inside itself. The card turns pointer events back on for itself (`pointer-events-auto` on its root) and
 * this hook keeps the dialog's document-level listeners from seeing a press or a focus move that belongs to the card:
 * a window listener in the capture phase runs before them and stops the event there. Review round 1, Codex 4.
 */
import { useEffect, type RefObject } from 'react';

export function useAboveModal(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const inCard = (n: EventTarget | null) => n instanceof Node && !!ref.current?.contains(n);
    // A press on the card is not a press outside the dialog.
    const onPointer = (e: Event) => {
      if (inCard(e.target)) e.stopPropagation();
    };
    // Focus arriving on the card (Tab, autofocus on Accept) is not focus escaping the dialog.
    const onFocusIn = (e: FocusEvent) => {
      if (inCard(e.target)) e.stopPropagation();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (inCard(e.relatedTarget)) e.stopPropagation();
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('focusout', onFocusOut, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('focusout', onFocusOut, true);
    };
  }, [ref]);
}
