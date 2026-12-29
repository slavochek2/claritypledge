import { Trans } from "@lingui/react/macro";
import { CheckCircle2, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/i18n/use-language";

/** The demo's last screen: what the two of you did, and a way to start again. */
export function DemoCompleteScreen({ partnerName, onStartNew }: { partnerName: string | null | undefined; onStartNew: () => void }) {
  useLanguage();
  return (
    <div className="container mx-auto px-4 py-8 md:py-12 max-w-md">
      <div className="text-center space-y-6">
        <PartyPopper className="h-16 w-16 text-green-600 mx-auto" />

        <h1 className="text-2xl font-serif font-bold">
          <Trans>Demo Complete!</Trans>
        </h1>

        <div className="p-6 bg-green-50 border border-green-200 rounded-lg">
          <CheckCircle2 className="h-8 w-8 text-green-500 mx-auto mb-3" />
          <p className="text-green-800">
            <Trans>You and <strong>{partnerName}</strong> completed all 5 levels!</Trans>
          </p>
        </div>

        <div className="space-y-3 text-left p-4 bg-muted/50 rounded-lg">
          <p className="font-medium"><Trans>What you experienced:</Trans></p>
          <ul className="text-sm text-muted-foreground space-y-1">
            <li><Trans>• Sharing facts, opinions, and values</Trans></li>
            <li><Trans>• Paraphrasing to verify understanding</Trans></li>
            <li><Trans>• Rating calibration (how well you estimate understanding)</Trans></li>
            <li><Trans>• Separating understanding from agreement</Trans></li>
          </ul>
        </div>

        <div className="pt-4 space-y-3">
          <p className="text-sm text-muted-foreground">
            <Trans>Ideas from this session have been saved to your backlog.</Trans>
          </p>
          <Button
            onClick={onStartNew}
            variant="outline"
            className="w-full"
          >
            <Trans>Start New Session</Trans>
          </Button>
        </div>
      </div>
    </div>
  );
}
