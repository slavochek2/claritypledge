/**
 * P1228: what a person sees when /auth/callback ends without a session — a Google sign-in or an
 * email link that was already used or has expired. Copy approved by the founder 2026-12-10.
 * "Sign in again" goes where P1325's email-link page sends a failure: a sign-up back to /signup,
 * a pledge to /sign-pledge, anyone else to /login (which refuses people without an account),
 * keeping an allowlisted `redirect` and its `action` (e.g. an event RSVP).
 */
import { Link } from "react-router-dom";
import { AlertCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { recoveryHref } from "./recovery-href";

export function SignInDidNotFinish({ search }: { search: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="text-center space-y-6 max-w-md">
        <div className="flex justify-center">
          <div className="h-16 w-16 bg-amber-100 dark:bg-amber-900/30 rounded-full flex items-center justify-center">
            <AlertCircleIcon className="w-8 h-8 text-amber-600 dark:text-amber-400" />
          </div>
        </div>
        <div className="space-y-2">
          <h1 className="text-3xl font-bold">Sign-in didn&apos;t finish</h1>
          <p className="text-lg text-muted-foreground">
            This sign-in was already used or has expired. Each one works only once. Please sign in again.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-4">
          <Button asChild size="lg">
            <Link to={recoveryHref(new URLSearchParams(search))}>Sign in again</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/">Return home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
