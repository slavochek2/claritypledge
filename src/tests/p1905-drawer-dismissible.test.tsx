/**
 * @file p1905-drawer-dismissible.test.tsx
 * @description P1905: on a phone a dismissible drawer is vaul (swipe to close); a
 * `dismissible={false}` drawer (the /live rating drawers) stays a plain panel with no
 * gesture, no handle and no tap-to-close. The gesture itself is covered in e2e/p1905-*.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';

function renderOnPhone(dismissible: boolean, onOpenChange = vi.fn()) {
  render(
    <Drawer open dismissible={dismissible} modal={false} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerTitle>Title</DrawerTitle>
        <DrawerDescription>Description</DrawerDescription>
      </DrawerContent>
    </Drawer>,
  );
  return onOpenChange;
}

describe('P1905 drawer on a phone', () => {
  const width = window.innerWidth;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 1 });
  });
  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: 0 });
  });

  it('a dismissible drawer is the library sheet, with its gestures', () => {
    renderOnPhone(true);
    expect(document.querySelector('[data-vaul-drawer]')).not.toBeNull();
  });

  it('a non-dismissible drawer has no gesture, no handle and ignores a tap outside', () => {
    const onOpenChange = renderOnPhone(false);
    expect(document.querySelector('[data-vaul-drawer]')).toBeNull();
    expect(document.querySelector('.bg-muted')).toBeNull();
    fireEvent.click(document.querySelector('[role="presentation"]')!);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Title');
  });
});
