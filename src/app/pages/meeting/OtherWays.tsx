/**
 * @file OtherWays.tsx
 * @description P1955 (founder, 2026-12-29): the way from the name or the email back to the three choices, under the button it is the other choice
 * to. It replaced a Back that floated far above the step.
 */
import { useLanguage } from '@/i18n/use-language';
import { Button } from '@/components/ui/button';
import { DARK_QUIET } from './meeting-dark';
import { DOOR_COPY } from './door-copy';

export function OtherWays({ onPress }: { onPress: () => void }) {
  useLanguage();
  return (
    <Button type="button" variant="ghost" className={`h-11 w-full ${DARK_QUIET}`} onClick={onPress} data-testid="door-other-ways">
      {DOOR_COPY.otherWays}
    </Button>
  );
}
