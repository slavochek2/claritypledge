/**
 * @file RequestToListenUnder.tsx
 * @description P1857 round 7, D90: "Request to listen" under a card in a call's chat, in the words and with the hand of the
 * button above the tray; short and on the right, like the other buttons under a card. Never filled (D19).
 */
import { useLanguage } from '@/i18n/use-language';
import { Hand } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function RequestToListenUnder({ testId, onPress }: { testId: string; onPress: () => void }) {
  useLanguage();
  return (
    <div className="mt-1.5 flex justify-end">
      <Button type="button" variant="outline" size="sm" data-testid={testId} onClick={onPress} className="min-h-10 gap-1.5 text-sm">
        <Hand className="h-4 w-4" aria-hidden="true" />
        {LISTENING_GAME_UI.pullUpToSpeak}
      </Button>
    </div>
  );
}
