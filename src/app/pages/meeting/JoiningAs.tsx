/**
 * @file JoiningAs.tsx
 * @description P1955 (founder, 2026-12-29): who the host will see, on every screen where the person asks or waits: signed in and guest looked the same.
 */
import { useLanguage } from '@/i18n/use-language';
import { DARK_MUTED } from './meeting-dark';
import { DOOR_COPY } from './door-copy';

export function JoiningAs({ name, guest }: { name: string; guest: boolean }) {
  useLanguage();
  const who = name.trim();
  if (!who) return null;
  return (
    <p className={`max-w-full break-words text-sm ${DARK_MUTED}`} data-testid="joining-as">
      {DOOR_COPY.joiningAs(who, guest)}
    </p>
  );
}
