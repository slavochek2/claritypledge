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
  it('your own profile by its id, or with different letter case, is still yours', () => {
    expect(isShellEntryActive('profile', '/p/user-id-1234', 'ana', 'user-id-1234')).toBe(true);
    expect(isShellEntryActive('profile', '/p/ANA', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/P/ana', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/me/', 'ana')).toBe(true);
  });
  it('Partners owns its page with a trailing slash and below; another person\'s Partners page is nobody\'s', () => {
    expect(isShellEntryActive('profile', '/p/ana/partners/', 'ana')).toBe(false);
    expect(isShellEntryActive('partners', '/p/ana/partners/', 'ana')).toBe(true);
    expect(isShellEntryActive('partners', '/p/user-id-1234/partners', 'ana', 'user-id-1234')).toBe(true);
    expect(isShellEntryActive('partners', '/p/tom/partners', 'ana')).toBe(false);
    expect(isShellEntryActive('profile', '/p/tom/partners', 'ana')).toBe(false);
  });
  it('letter case does not matter for the Partners page, /me or your profile id', () => {
    expect(isShellEntryActive('partners', '/p/ana/Partners', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/p/ana/Partners', 'ana')).toBe(false);
    expect(isShellEntryActive('profile', '/ME', 'ana')).toBe(true);
    expect(isShellEntryActive('profile', '/p/USER-ID-1234', 'ana', 'user-id-1234')).toBe(true);
  });
  it('a malformed address lights nothing', () => {
    expect(isShellEntryActive('profile', '/p/%E0%A4%A', 'ana')).toBe(false);
  });
  it('nothing is lit on a profile while your own handle is unknown', () => {
    expect(isShellEntryActive('profile', '/p/tom', null)).toBe(false);
  });
});
