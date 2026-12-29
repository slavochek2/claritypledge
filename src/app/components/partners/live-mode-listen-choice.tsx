import { Trans } from '@lingui/react/macro';
import { Button } from '@/components/ui/button';

/**
 * The listener's choice in the /live action bar: explain back what they heard, or speak freely.
 * A function, not a component, so a change of phase keeps the buttons and the focus on them.
 */
export function listenOrSpeakButtons({ onExplainBackStart, onSharePerspective }: {
  onExplainBackStart: () => void;
  onSharePerspective: () => void;
}) {
  return (
    <>
      <Button
        size="lg"
        className="w-full"
        onClick={onExplainBackStart}
      >
        <Trans>Explain back what I heard</Trans>
      </Button>
      <Button variant="ghost" size="sm" className="text-muted-foreground min-h-11" onClick={onSharePerspective}>
        <Trans>Speak freely</Trans>
      </Button>
    </>
  );
}
