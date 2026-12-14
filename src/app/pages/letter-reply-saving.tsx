import { Button } from "@/components/ui/button";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";

/** P1842: what a signed-in reader sees on the sign-up page: the loader, or a failed save with a retry. */
export function LetterReplySaving({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) return <ClarityPageLoader />;
  return (
    <div className="container mx-auto px-4 py-8 md:py-12 max-w-lg">
      <div className="bg-card border border-border rounded-lg shadow-sm p-6 md:p-8 space-y-6 text-center">
        <div role="alert" className="space-y-2">
          <p>Something went wrong saving your response. Please try again.</p>
          <p>Your answers are still here.</p>
        </div>
        <Button className="w-full min-h-11" onClick={onRetry}>Try again</Button>
      </div>
    </div>
  );
}
