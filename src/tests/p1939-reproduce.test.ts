/**
 * @file p1939-reproduce.test.ts
 * @description P1939: "My Profile" (sidebar, top navigation) and "You" (phone bar) are lit only on
 * your own profile, never on another person's. One rule serves the shell and the older top navigation.
 */
import { describe, expect, it } from 'vitest';
import { isShellEntryActive } from '@/app/components/layout/app-shell/shell-nav';

describe('P1939: the profile entry is lit only on your own profile', () => {
  it("is not lit on another person's profile", () => {
    expect(isShellEntryActive('profile', '/p/tom', 'ana')).toBe(false);
    expect(isShellEntryActive('profile', '/p/tom/stories', 'ana')).toBe(false);
  });
  it('is not lit on a profile whose address only starts like yours', () => {
    expect(isShellEntryActive('profile', '/p/anabel', 'ana')).toBe(false);
  });
  it('is lit on your own profile, its subpages and /me', () => {
    expect(isShellEntryActive('profile', '/p/ana', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/p/ana/stories', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/me', 'ana')).toBe(true);
  });
  it('a handle that needs encoding matches its own address', () => {
    expect(isShellEntryActive('profile', '/p/amy%20lee', 'amy lee')).toBe(true);
  });
  it('Partners and canvas pages stay with their own entries', () => {
    expect(isShellEntryActive('profile', '/p/ana/partners', 'ana')).toBe(false);
    expect(isShellEntryActive('profile', '/p/ana/canvas/q4_plan', 'ana')).toBe(false);
  });
  it('nothing is lit on a profile while your own handle is unknown', () => {
    expect(isShellEntryActive('profile', '/p/tom', null)).toBe(false);
  });
});
