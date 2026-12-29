import { Trans } from "@lingui/react/macro";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { MissingNoIndex } from "@/app/components/missing-no-index";

/** The profile page's "not found" view. It marks the page noindex only when the database confirms there is no such profile. */
export function ProfileNotFound({ id }: { id: string | undefined }) {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center space-y-4">
        <MissingNoIndex kind="profile" id={id} />
        <h1 className="text-3xl font-bold text-foreground"><Trans>Profile Not Found</Trans></h1>
        <p className="text-muted-foreground">
          <Trans>This profile doesn't exist or has been removed.</Trans>
        </p>
        <Link to="/">
          <Button>
            <Trans>Go to Home</Trans>
          </Button>
        </Link>
      </div>
    </div>
  );
}
