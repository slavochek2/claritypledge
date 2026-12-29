/**
 * @file settings-page.tsx
 * @description Protected settings page where authenticated users can edit their profile.
 * Redirects unauthenticated users to /sign-pledge.
 */
import { LanguageRow } from "@/i18n/language-select";
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { AppVersionLine } from "@/app/components/settings/app-version-line";
import { EmailsSection } from "@/app/components/settings/emails-section";
import { LogOutEverywhere } from "@/app/components/settings/log-out-everywhere";
import { useAuth } from "@/auth";
import { updateProfile, setMyPledge, eraseMyAccount } from "@/app/data/api";
import { recordingSegmentStore } from "@/lib/recording/segment-store";
import { toast } from "sonner";
import { Loader2Icon, CheckIcon, ShieldOffIcon, Trash2Icon } from "lucide-react";
import { ClarityPageLoader } from "@/components/ui/clarity-loader";
import { analytics } from "@/lib/mixpanel";
import { Button } from "@/components/ui/button";
import { PageFrame, PageHeader } from "@/app/components/layout/page-header";
import { YourReportsSection } from "@/app/components/report/your-reports-section";
import { getMyReports } from "@/app/data/reports";
import { ProfilePhotoField } from "@/app/components/profile/profile-photo-field";

function NoPledgeNote() {
  return (
    <div className="mt-12 pt-8 border-t border-border text-sm">
      <h2 className="font-medium mb-3 text-muted-foreground"><Trans>Pledge</Trans></h2>
      <span className="text-muted-foreground"><Trans>You don&apos;t have an active pledge.</Trans> </span>
      <Link to="/sign-pledge" className="text-primary hover:underline">
        <Trans>Take the Clarity Pledge</Trans>
      </Link>
    </div>
  );
}

/** P524 withdraw, shown in the Danger zone beside deletion (P1815 UAT). */
function WithdrawPledge({ slug, refreshProfile }: { slug: string; refreshProfile: () => Promise<void> }) {
  useLanguage();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const withdraw = async () => {
    setBusy(true);
    try {
      // P880: has_pledged is server-controlled — route withdrawal through
      // set_my_pledge(false) (a false transition always succeeds for the owner).
      const { error } = await setMyPledge(false);
      if (error) {
        toast.error(t`Failed to withdraw pledge. Please try again.`);
        return;
      }
      analytics.track("pledge_withdrawn", { profile_slug: slug });
      toast.success(t`Pledge withdrawn.`);
      setConfirming(false);
      // The withdrawal already landed: a failed refresh only delays the page catching up.
      await refreshProfile().catch(() => {});
    } catch {
      toast.error(t`Failed to withdraw pledge. Please try again.`);
    } finally {
      setBusy(false);
    }
  };
  if (!confirming) {
    return (
      <button
        onClick={() => setConfirming(true)}
        className="min-h-10 flex w-fit items-center gap-2 text-sm text-red-600 hover:text-red-700 transition-colors"
      >
        <Trans>Withdraw my pledge</Trans>
      </button>
    );
  }
  return (
    <div className="mb-4 rounded-lg border border-border p-4 space-y-3">
      <p className="text-sm">
        <Trans>Your pledge will be removed and you won&apos;t appear on the pledgers page.
        Your account and all your content stay. You can re-take the pledge anytime.</Trans>
      </p>
      <div className="flex gap-3">
        <Button variant="destructive" size="sm" className="min-h-10" disabled={busy} onClick={withdraw}>
          {busy ? (
            <><Loader2Icon className="w-3 h-3 animate-spin" /> <Trans>Withdrawing...</Trans></>
          ) : (
            <><ShieldOffIcon className="w-3 h-3" /> <Trans>Withdraw pledge</Trans></>
          )}
        </Button>
        <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setConfirming(false)} disabled={busy}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </div>
  );
}

/** The signed-in person's own sections: which emails they get (P1815), then their reports (P1763). */
function OwnSections({ user }: { user: { id: string } | null }) {
  const { hash } = useLocation();
  useEffect(() => {
    if (user && hash === "#emails") document.getElementById("emails")?.scrollIntoView?.();
  }, [user, hash]);
  // "Your reports" shows only to someone who has filed one; a failed check shows it, so its own retry is reachable.
  const userId = user?.id;
  const [hasReports, setHasReports] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    setHasReports(false);
    // One read per Settings visit, and none while the tab is hidden (metered-services rule 3).
    const check = () => {
      if (document.visibilityState === "hidden") return;
      document.removeEventListener("visibilitychange", check);
      getMyReports().then((rows) => live && setHasReports(rows.length > 0), () => live && setHasReports(true));
    };
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, [userId]);
  if (!user) return null;
  return (
    <>
      <EmailsSection userId={user.id} />
      {hasReports && <YourReportsSection userId={user.id} />}
      <LogOutEverywhere userId={user.id} />
    </>
  );
}

function DangerZoneHeading() {
  useLanguage();
  return (
    <>
      <h2 className="text-sm font-semibold mb-1 text-destructive"><Trans>Danger zone</Trans></h2>
      <p className="text-xs text-muted-foreground mb-3"><Trans>Deleting your account can&apos;t be undone.</Trans></p>
    </>
  );
}

function PledgeAndLanguage({ hasPledged }: { hasPledged: boolean }) {
  return (
    <>
      {!hasPledged && <NoPledgeNote />}
      <LanguageRow place="settings" className="mt-12 border-t border-border pt-6" />
    </>
  );
}

export function SettingsPage() {
  useLanguage();
  const navigate = useNavigate();
  const { user, session, isLoading: authLoading, refreshProfile, signOut } = useAuth();

  // Form state
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [bio, setBio] = useState("");
  const [reason, setReason] = useState("");

  // UI state
  const [isSaving, setIsSaving] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);
  // P520: account deletion
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; linkedinUrl?: string }>({});
  const hasTrackedPageView = useRef(false);

  // Track page view (once per mount, after auth loaded)
  useEffect(() => {
    if (!authLoading && session && user && !hasTrackedPageView.current) {
      hasTrackedPageView.current = true;
      analytics.track('settings_page_viewed', {
        profile_slug: user.slug,
      });
    }
  }, [authLoading, session, user]);

  // Populate form with current profile data — once per user. A later refreshProfile() (e.g. a
  // photo change, P1418) must not overwrite edits the user hasn't saved yet.
  const populatedFor = useRef<string | null>(null);
  useEffect(() => {
    if (user && populatedFor.current !== user.id) {
      populatedFor.current = user.id;
      setName(user.name || "");
      setRole(user.role || "");
      setLinkedinUrl(user.linkedinUrl || "");
      setBio(user.bio || "");
      setReason(user.reason || "");
    }
  }, [user]);

  // Redirect unauthenticated users
  useEffect(() => {
    if (!authLoading && !session) {
      navigate("/sign-pledge");
    }
  }, [authLoading, session, navigate]);

  // Track changes
  useEffect(() => {
    if (!user) return;

    const changed =
      name !== (user.name || "") ||
      role !== (user.role || "") ||
      linkedinUrl !== (user.linkedinUrl || "") ||
      bio !== (user.bio || "") ||
      reason !== (user.reason || "");

    setHasChanges(changed);
  }, [name, role, linkedinUrl, bio, reason, user]);

  // Validation
  const validate = (): boolean => {
    const newErrors: { name?: string; linkedinUrl?: string } = {};

    if (!name.trim()) {
      newErrors.name = t`Name is required`;
    } else {
      // Validate full name format (first and last, each 2+ chars) - consistent with pledge form
      const nameParts = name.trim().split(/\s+/);
      if (nameParts.length < 2 || nameParts.some(part => part.length < 2)) {
        newErrors.name = t`Please enter your full name (first and last, each at least 2 characters)`;
      }
    }

    // Validate LinkedIn URL if provided
    if (linkedinUrl.trim()) {
      try {
        const url = new URL(linkedinUrl.trim());
        // Must be HTTPS and exactly linkedin.com domain (not subdomain impersonation)
        const isValidLinkedIn =
          url.protocol === "https:" &&
          (url.hostname === "linkedin.com" ||
            url.hostname === "www.linkedin.com" ||
            url.hostname.endsWith(".linkedin.com"));

        if (!isValidLinkedIn) {
          newErrors.linkedinUrl =
            t`Please enter a valid LinkedIn URL (e.g., https://linkedin.com/in/yourprofile)`;
        }
      } catch {
        newErrors.linkedinUrl =
          t`Please enter a valid LinkedIn URL (e.g., https://linkedin.com/in/yourprofile)`;
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validate() || !user?.id) return;

    setIsSaving(true);

    const { error } = await updateProfile(user.id, {
      name: name.trim(),
      role: role.trim() || undefined,
      linkedin_url: linkedinUrl.trim() || undefined,
      bio: bio.trim() || null,
      reason: reason.trim() || undefined,
    });

    if (error) {
      analytics.track('profile_update_error', {
        profile_slug: user?.slug,
      });
      toast.error(t`Failed to save changes. Please try again.`);
      setIsSaving(false);
      return;
    }

    // Refresh profile in auth context
    await refreshProfile();

    analytics.track('profile_updated', {
      profile_slug: user?.slug,
      fields_updated: [
        name.trim() !== (user?.name || '') && 'name',
        role.trim() !== (user?.role || '') && 'role',
        linkedinUrl.trim() !== (user?.linkedinUrl || '') && 'linkedin',
        reason.trim() !== (user?.reason || '') && 'reason',
      ].filter(Boolean),
    });
    toast.success(t`Profile updated successfully!`);
    setHasChanges(false);
    setIsSaving(false);
  };

  // P520: typed-name confirmation, then one RPC, then a LOCAL sign-out (the server
  // session is already gone) and out. The confirm button is never rendered disabled —
  // a mismatch is a state the user can see and fix, not a dead control (P955).
  const handleDeleteAccount = async () => {
    if (!user) return;
    if (deleteConfirmName.trim() !== user.name.trim()) {
      setDeleteError(t`Type your name exactly as shown to confirm.`);
      return;
    }
    setDeleteError(null);
    setIsDeleting(true);

    const { error } = await eraseMyAccount();
    if (error) {
      // The RPC is one transaction: an error means nothing was erased.
      toast.error(t`Couldn't delete your account — nothing was changed. Please try again.`);
      setIsDeleting(false);
      return;
    }

    // P1799: video of them still waiting to be sent stays in this browser otherwise; nobody could send or clear it.
    await recordingSegmentStore().removeUser(user.id).catch(() => 0);
    analytics.track('account_deleted');
    await signOut({ scope: 'local' });
    toast.success(t`Your account has been deleted.`);
    navigate("/");
  };

  // Show the page loader while checking auth
  if (authLoading) return <ClarityPageLoader />;

  // Don't render if not authenticated (redirect will happen)
  if (!session) {
    return null;
  }

  return (
    <PageFrame size="reading">
      {/* P1512: Settings is a menu destination with the shell beside it, so no Back above the title. */}
      <PageHeader title={t`Settings`} description={t`Update your public profile information`} />

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-6">
        {/* P1418: Photo */}
        {user && (
          <ProfilePhotoField
            userId={user.id}
            name={user.name}
            avatarUrl={user.avatarUrl}
            avatarColor={user.avatarColor}
            avatarProvider={user.avatarProvider}
            isPledger={!!user.hasPledged}
            googleAvatarUrl={
              typeof session.user.user_metadata?.picture === "string"
                ? session.user.user_metadata.picture
                : undefined
            }
            onChanged={refreshProfile}
          />
        )}

        {/* Name */}
        <div>
          <label
            htmlFor="name"
            className="block text-sm font-medium mb-2"
          >
            <Trans>Name</Trans> <span className="text-red-500">*</span>
          </label>
          <input
            id="name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-describedby={errors.name ? "name-error" : undefined}
            aria-invalid={errors.name ? "true" : undefined}
            className={`w-full px-4 py-3 rounded-lg border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              errors.name ? "border-red-500" : "border-input"
            }`}
            placeholder={t`Your full name`}
          />
          {errors.name && (
            <p id="name-error" className="text-sm text-red-500 mt-1" role="alert">{errors.name}</p>
          )}
        </div>

        {/* Role */}
        <div>
          <label
            htmlFor="role"
            className="block text-sm font-medium mb-2"
          >
            <Trans>Role / Position</Trans>
          </label>
          <input
            id="role"
            type="text"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="w-full px-4 py-3 rounded-lg border border-input bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder={t`e.g., Product Manager at Acme Inc`}
          />
        </div>

        {/* Bio */}
        <div>
          <label htmlFor="bio" className="block text-sm font-medium mb-2">
            <Trans>Bio</Trans>
          </label>
          <textarea
            id="bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={160}
            rows={3}
            className="w-full px-4 py-3 rounded-lg border border-input bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-none text-base md:text-sm"
            placeholder={t`A short description about you...`}
            aria-describedby="bio-counter"
          />
          <div className="flex justify-between mt-1">
            <span className="text-xs text-muted-foreground"><Trans>Paste URLs or write <code className="text-xs bg-muted px-1 py-0.5 rounded">[click here](https://...)</code> for named links</Trans></span>
            <span
              id="bio-counter"
              aria-live="polite"
              className={`text-xs ${bio.length >= 160 ? 'text-red-500' : 'text-muted-foreground'}`}
            >
              {bio.length}/160
            </span>
          </div>
        </div>

        {/* LinkedIn URL */}
        <div>
          <label
            htmlFor="linkedin"
            className="block text-sm font-medium mb-2"
          >
            <Trans>LinkedIn URL</Trans>
          </label>
          <input
            id="linkedin"
            type="url"
            value={linkedinUrl}
            onChange={(e) => setLinkedinUrl(e.target.value)}
            aria-describedby={errors.linkedinUrl ? "linkedin-error" : undefined}
            aria-invalid={errors.linkedinUrl ? "true" : undefined}
            className={`w-full px-4 py-3 rounded-lg border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              errors.linkedinUrl ? "border-red-500" : "border-input"
            }`}
            placeholder="https://linkedin.com/in/yourprofile"
          />
          {errors.linkedinUrl && (
            <p id="linkedin-error" className="text-sm text-red-500 mt-1" role="alert">{errors.linkedinUrl}</p>
          )}
        </div>

        {/* Reason */}
        <div>
          <label
            htmlFor="reason"
            className="block text-sm font-medium mb-2"
          >
            <Trans>What inspired me to take the pledge?</Trans>
          </label>
          <textarea
            id="reason"
            value={reason}
            onChange={(e) => {
              const val = e.target.value;
              setReason(val.length <= 280 ? val : val.slice(0, 280));
            }}
            maxLength={280}
            rows={4}
            className="w-full px-4 py-3 rounded-lg border border-input bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring resize-none"
            placeholder={t`Share why clear communication matters to you...`}
          />
          <div className="flex justify-end mt-1">
            <span className={`text-sm ${reason.length >= 280 ? 'text-red-500' : 'text-muted-foreground'}`}>
              {reason.length}/280
            </span>
          </div>
        </div>

        {/* Submit Button */}
        <div className="pt-4">
          <Button
            type="submit"
            disabled={!hasChanges || isSaving}
          >
            {isSaving ? (
              <>
                <Loader2Icon className="w-4 h-4 animate-spin" />
                <Trans>Saving...</Trans>
              </>
            ) : (
              <>
                <CheckIcon className="w-4 h-4" />
                <Trans>Save Changes</Trans>
              </>
            )}
          </Button>
          {!hasChanges && !isSaving && (
            <span className="ml-4 text-sm text-muted-foreground">
              <Trans>No changes to save</Trans>
            </span>
          )}
        </div>
      </form>

      <PledgeAndLanguage hasPledged={!!user?.hasPledged} />

      {/* P1815 emails, then P1763 the reporter's own reports and decisions */}
      <OwnSections user={user} />

      {/* P520: Account deletion */}
      <div className="mt-12 rounded-lg border border-destructive/40 p-4">
        <DangerZoneHeading />

        {!showDeleteConfirm ? (
          <button
            onClick={() => setShowDeleteConfirm(true)}
            className="min-h-10 flex w-fit items-center gap-2 text-sm text-red-600 hover:text-red-700 transition-colors"
          >
            <Trans>Delete my account</Trans>
          </button>
        ) : (
          <div className="space-y-4">
            <p className="text-sm font-medium"><Trans>Delete your account?</Trans></p>
            <div className="text-sm text-muted-foreground space-y-2">
              <p><Trans>This happens immediately and can&apos;t be undone.</Trans></p>
              <p>
                <Trans><span className="font-medium text-foreground">Erased:</span> your profile, your
                stories and positions, endorsements you received, event registrations, letters
                you sent, your call recordings, and your login. Your name is removed from sessions and agreements you
                shared with others.</Trans>
              </p>
              <p>
                <Trans><span className="font-medium text-foreground">Kept, without your name:</span> points
                you created and events you hosted stay for the people who use them, shown as
                &ldquo;Deleted user&rdquo;.</Trans>
              </p>
              <p><Trans>You can sign up again later with the same email.</Trans></p>
            </div>

            <div>
              <label htmlFor="delete-confirm-name" className="block text-sm font-medium mb-2">
                <Trans>Type your name to confirm:{" "}
                <span className="font-normal text-muted-foreground">{user?.name}</span></Trans>
              </label>
              <input
                id="delete-confirm-name"
                type="text"
                value={deleteConfirmName}
                onChange={(e) => {
                  setDeleteConfirmName(e.target.value);
                  if (deleteError) setDeleteError(null);
                }}
                autoComplete="off"
                aria-describedby={deleteError ? "delete-confirm-error" : undefined}
                aria-invalid={deleteError ? "true" : undefined}
                className={`w-full px-4 py-3 rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-ring ${
                  deleteError ? "border-red-500" : "border-input"
                }`}
                placeholder={user?.name}
              />
              {deleteError && (
                <p id="delete-confirm-error" className="text-sm text-red-500 mt-1" role="alert">
                  {deleteError}
                </p>
              )}
            </div>

            <div className="flex gap-3">
              <Button
                variant="destructive"
                className="min-h-10"
                disabled={isDeleting}
                onClick={handleDeleteAccount}
              >
                {isDeleting ? (
                  <><Loader2Icon className="w-4 h-4 animate-spin" /> <Trans>Deleting...</Trans></>
                ) : (
                  <><Trash2Icon className="w-4 h-4" /> <Trans>Delete my account</Trans></>
                )}
              </Button>
              <Button
                variant="ghost"
                className="min-h-10"
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setDeleteConfirmName("");
                  setDeleteError(null);
                }}
                disabled={isDeleting}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </div>
        )}

        {/* P524: withdraw sits below deletion, so the caption above Delete stays next to it (founder, P1815 UAT) */}
        {user?.hasPledged && <WithdrawPledge slug={user.slug} refreshProfile={refreshProfile} />}
      </div>

      <AppVersionLine />
    </PageFrame>
  );
}
