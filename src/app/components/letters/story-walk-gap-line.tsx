import { Trans } from '@lingui/react/macro';
import { useLanguage } from '@/i18n/use-language';

interface StoryGapLineProps {
  perspective: 'sender' | 'receiver';
  gap: number;
  /** The reader rates their own understanding higher than the author believes it is. */
  isOverconfident: boolean;
  senderName: string;
  receiverName: string | null;
}

/** P904 R10: which way the author's belief and the reader's confidence differ, in one line. */
export function StoryGapLine({ perspective, gap, isOverconfident, senderName, receiverName }: StoryGapLineProps) {
  useLanguage();
  return (
    <p className="text-sm text-muted-foreground text-center w-full max-w-sm mx-auto -mt-4">
      {perspective === 'sender' ? (
        // Author viewing their own letter: the partner is the receiver.
        gap === 0 ? (
          receiverName != null
            ? <Trans>You believe {receiverName} understand <span className="font-semibold text-foreground">exactly as much</span> as they think</Trans>
            : <Trans>You believe they understand <span className="font-semibold text-foreground">exactly as much</span> as they think</Trans>
        ) : isOverconfident ? (
          receiverName != null
            ? <Trans>You think {receiverName} understand <span className="font-semibold text-foreground">less</span> than they think</Trans>
            : <Trans>You think they understand <span className="font-semibold text-foreground">less</span> than they think</Trans>
        ) : (
          receiverName != null
            ? <Trans>You think {receiverName} understand <span className="font-semibold text-foreground">more</span> than they think</Trans>
            : <Trans>You think they understand <span className="font-semibold text-foreground">more</span> than they think</Trans>
        )
      ) : (
        // Receiver viewing: the sender holds the belief about "you".
        gap === 0 ? (
          <><Trans>{senderName} believes you understand{' '}
            <span className="font-semibold text-foreground">exactly as much</span> as you think</Trans></>
        ) : isOverconfident ? (
          <Trans>{senderName} thinks you understand <span className="font-semibold text-foreground">less</span> than you think</Trans>
        ) : (
          <Trans>{senderName} thinks you understand <span className="font-semibold text-foreground">more</span> than you think</Trans>
        )
      )}
    </p>
  );
}
