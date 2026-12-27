/**
 * P1943: a ringing call has two screens that must look like one: the page's (IncomingCall.tsx) and the one the Android app
 * draws over the lock (CallScreen.java). They were built apart and nothing noticed; here the words and colours are read
 * from both sides' real files, so a change to one side alone fails.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import colors from 'tailwindcss/colors';
import { describe, expect, it } from 'vitest';
import { INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const APP = 'android/app/android/app/src/main';
const java = read(`${APP}/java/com/claritypledge/app/CallScreen.java`);
const strings = read(`${APP}/res/values/strings.xml`);
const page = read('src/app/components/calls/IncomingCall.tsx');
const button = read('src/app/components/calls/RoundButton.tsx');
const rings = read('src/app/components/calls/CallRings.tsx');
const avatar = read('src/components/ui/person-avatar.tsx');

const word = (name: string) => strings.match(new RegExp(`<string name="${name}">([^<]*)</string>`))?.[1];
const native = (name: string) => {
  const hex = java.match(new RegExp(`static final int ${name} = 0xFF([0-9A-F]{6});`))?.[1];
  return hex && `#${hex.toLowerCase()}`;
};
/** The one Tailwind colour the page's source names at `pattern`, as a hex value. */
const tailwind = (source: string, pattern: RegExp) => {
  const [, hue, shade] = source.match(pattern) ?? [];
  return (colors as unknown as Record<string, Record<string, string>>)[hue]?.[shade];
};

describe('the locked phone and the page show one call screen', () => {
  it.each([
    ['incoming_voice', INCOMING_COPY.audio],
    ['incoming_video', INCOMING_COPY.video],
    ['accept', INCOMING_COPY.accept],
    ['decline', INCOMING_COPY.decline],
    ['incoming_from', INCOMING_COPY.label('%1$s')],
  ])('the words of %s are the page\'s', (name, copy) => {
    expect(word(name)).toBe(copy);
  });

  it.each([
    ['GROUND', tailwind(page, /const SHELL =\s*'[^']*\bbg-(neutral)-(\d+)/)],
    ['DOCK', tailwind(page, /const BUTTONS =\s*'[^']*\bbg-(neutral)-(\d+)/)],
    ['ACCEPT', tailwind(button, /accept: \['bg-([a-z]+)-(\d+)/)],
    ['DECLINE', tailwind(button, /end: \['bg-([a-z]+)-(\d+)/)],
    ['RING', tailwind(rings, /\bborder-([a-z]+)-(\d+)/)],
    ['INITIALS', avatar.match(/DEFAULT_AVATAR_COLOR = '(#[0-9A-Fa-f]{6})'/)?.[1].toLowerCase()],
  ])('the colour of %s is the page\'s', (name, colour) => {
    expect(colour).toMatch(/^#[0-9a-f]{6}$/);
    expect(native(name)).toBe(colour);
  });
});
