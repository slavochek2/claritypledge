import { TranslatedNote } from "@/i18n/translated-note";
import { useLanguage } from "@/i18n/use-language";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProfileStrengthBar } from "./profile-strength-bar";
import { BadgeCheckIcon, PenToolIcon } from "lucide-react";
import { usePledgeForm } from "@/hooks/use-pledge-form";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { useMemo, useEffect } from "react";
import { useAuth } from "@/auth";
import { profilePath } from "@/lib/profile-path";
import {
  PLEDGE_TEXT,
  YourRightTextTailwind,
  MyPromiseTextTailwind,
  ExceptionTextTailwind,
} from "@/app/content/pledge-text";

interface SignPledgeFormProps {
  onSuccess: () => void;
  onSwitchToLogin: () => void;
}

export function SignPledgeForm({
  onSuccess,
  onSwitchToLogin,
}: SignPledgeFormProps) {
  useLanguage();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();

  // P50/P64: Prefill vs Upgrade mode
  // - Prefill: ANY authenticated user who hasn't pledged gets form prefilled
  //   - Explicit: ?prefill=true query param
  //   - Implicit: Authenticated user with hasPledged=false (Google OAuth or email signup)
  // - Upgrade: Only VERIFIED users skip magic link (direct profile update)
  // Unverified users (e.g., /live) see prefilled form but still need magic link
  const isPrefillParam = searchParams.get('prefill') === 'true';
  // P64: Auto-prefill for authenticated non-pledgers (Google OAuth flow or email signup)
  const isAuthenticatedNonPledger = !!currentUser && !currentUser.hasPledged;
  const shouldPrefill = (isPrefillParam || isAuthenticatedNonPledger) && !!currentUser;
  const isUpgrading = shouldPrefill && currentUser?.isVerified;

  // P50: For upgrade flow, redirect directly to certificate on success
  const handleFormSuccess = () => {
    if (isUpgrading && currentUser) {
      // Upgrade success - redirect to certificate
      navigate(`${profilePath(currentUser.slug)}/pledge`, { replace: true });
    } else {
      // Standard flow - use parent's onSuccess (redirect to confirmation)
      onSuccess();
    }
  };

  const {
    formState: {
      name,
      email,
      role,
      linkedinUrl,
      reason,
      isSubmitting,
      error,
    },
    setters: {
      setName,
      setEmail,
      setRole,
      setLinkedinUrl,
      setReason
    },
    handleSubmit
  } = usePledgeForm({
    onSuccess: handleFormSuccess,
    isUpgrading,
    currentUser,
    isNameLocked: shouldPrefill, // P64: Name is locked when form is prefilled
  });

  // TODO: useVerificationGate — P273 left the take-pledge flow out of scope.
  // An unverified guest taking the pledge is the desired funnel entry point.
  // If the UX question of "what happens after submit for an already-unverified profile"
  // is answered, add: if (!checkVerified('take the pledge')) return;
  // in the submit handler here (or inside usePledgeForm).

  // P50: Prefill form fields for ANY authenticated user at ?prefill=true
  // This includes unverified /live users - they see prefilled data but still need magic link
  useEffect(() => {
    if (shouldPrefill && currentUser) {
      setName(currentUser.name);
      setEmail(currentUser.email);
      setRole(currentUser.role || '');
      setLinkedinUrl(currentUser.linkedinUrl || '');
      // Don't prefill reason - that's specific to the pledge
    }
  }, [shouldPrefill, currentUser, setName, setEmail, setRole, setLinkedinUrl]);

  // Profile strength calculation - requires email + reason (min 10 chars), then optional fields
  const profileStrength = useMemo(() => {
    const OPTIONAL_FIELDS_COUNT = 2; // role, linkedin only (reason is now required)

    const hasEmail = email.trim().length > 0;
    const hasReason = reason.trim().length >= 10;

    // Must have required fields to show any strength
    if (!hasEmail || !hasReason) return { filled: 0, percentage: 0 };

    let filled = 0;
    if (role.trim()) filled++;
    if (linkedinUrl.trim()) filled++;

    // Base 50% for required fields, remaining 50% split between optional
    const percentage = 50 + Math.round((filled / OPTIONAL_FIELDS_COUNT) * 50);
    return { filled, percentage };
  }, [email, role, linkedinUrl, reason]);

  // Reason validation
  const reasonError = reason.trim().length > 0 && reason.trim().length < 10
    ? t`Please write at least 10 characters`
    : "";

  return (
    <div className="space-y-4 md:space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4 md:space-y-6">
      {/* Double Border Frame - Matching Certificate */}
      <div
        className="rounded-lg p-4 md:p-12 bg-[#FDFBF7] shadow-[0_20px_60px_-15px_rgba(0,0,0,0.3)]"
        style={{
          border: "8px solid #002B5C",
          outline: "2px solid #002B5C",
          outlineOffset: "-12px",
        }}
      >
        {/* Document Header */}
        <div className="text-center space-y-1.5 md:space-y-2 pb-4 md:pb-6 border-b-2 border-[#002B5C]">
          <h2
            className="text-2xl md:text-4xl font-serif tracking-wide text-[#1A1A1A]"
            style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
          >
            {PLEDGE_TEXT.title}
          </h2>
          <p className="text-[10px] md:text-xs text-[#1A1A1A]/60 uppercase tracking-[0.2em] font-sans">
            {PLEDGE_TEXT.subtitle}
          </p>
        </div>

        {/* Pledge Text with Name Input */}
        <div className="space-y-4 md:space-y-6 py-4 md:py-6">
          <div className="text-base md:text-lg leading-relaxed text-[#1A1A1A]">
            {/* One sentence for the translator: where the name stands in it differs by language. */}
            <span
              className="font-serif"
              style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
            >
              <Trans>I,{" "}
                <Input
                  id="name"
                  type="text"
                  placeholder={t`John Smith`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  title={shouldPrefill ? t`Your name (from profile)` : t`Enter your full name as it will appear on your certificate`}
                  className="inline-block w-auto min-w-[140px] md:min-w-[150px] mx-1 md:mx-2 px-2 md:px-3 py-0.5 md:py-1 border-0 border-b-2 border-[#1A1A1A] rounded-none bg-transparent focus-visible:ring-0 focus-visible:border-blue-600 font-serif text-base md:text-lg h-auto"
                  style={{ fontFamily: '"Playfair Display", Georgia, serif' }}
                  readOnly={shouldPrefill}
                />, hereby commit to <span className="font-semibold">everyone</span>
              —including strangers, people I disagree with, and even those I
              dislike:</Trans>
            </span>
          </div>

          {/* Divider */}
          <div className="border-t border-[#1A1A1A]/20 my-3 md:my-4" />

          {/* Your Right Section - Matching Certificate Design */}
          <div className="space-y-2 md:space-y-4">
            <h3 className="text-lg md:text-2xl font-bold text-blue-600 tracking-wide">
              {PLEDGE_TEXT.yourRight.heading}
            </h3>
            <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A]">
              <YourRightTextTailwind />
            </p>
          </div>

          {/* My Promise Section - Matching Certificate Design */}
          <div className="space-y-2 md:space-y-4">
            <h3 className="text-lg md:text-2xl font-bold text-blue-600 tracking-wide">
              {PLEDGE_TEXT.myPromise.heading}
            </h3>
            <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A]">
              <MyPromiseTextTailwind />
            </p>
          </div>

          {/* The Exception Section - Matching Certificate Design */}
          <div className="space-y-2 md:space-y-4">
            <h3 className="text-lg md:text-2xl font-bold text-blue-600 tracking-wide">
              {PLEDGE_TEXT.exception.heading}
            </h3>
            <p className="text-base md:text-lg leading-relaxed text-[#1A1A1A]">
              <ExceptionTextTailwind />
            </p>
          </div>
        </div>

        {/* Verification Details Section */}
        <div className="space-y-3 md:space-y-4 pt-4 md:pt-6 border-t-2 border-[#002B5C]">
          {/* Profile Strength Indicator */}
          <ProfileStrengthBar filled={profileStrength.filled} percentage={profileStrength.percentage} />

          {/* P50: Hide email for prefilled users (already have it from profile) */}
          {!shouldPrefill && (
            <div className="space-y-1.5 md:space-y-2">
              <Label htmlFor="email" className="text-sm text-[#1A1A1A]/70">
                <Trans>Email</Trans>
              </Label>
              <Input
                id="email"
                type="email"
                placeholder="your@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="border-0 border-b-2 border-[#1A1A1A] rounded-none focus-visible:border-blue-600 focus-visible:ring-0 bg-transparent px-0"
              />
            </div>
          )}

          <div className="space-y-1 md:space-y-2">
            <Label htmlFor="reason" className="text-sm text-[#1A1A1A]/70">
              <Trans>What past experiences motivate you to take the Clarity Pledge?</Trans>
            </Label>
            <textarea
              id="reason"
              placeholder=""
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              minLength={10}
              rows={2}
              maxLength={280}
              className={`w-full px-0 py-2 border-0 border-b-2 rounded-none bg-transparent focus-visible:outline-none focus-visible:ring-0 resize-none text-base md:text-sm md:h-auto ${
                reasonError ? "border-red-400 focus-visible:border-red-500" : "border-[#1A1A1A] focus-visible:border-blue-600"
              }`}
            />
            <div className="flex justify-between items-center">
              {reasonError ? (
                <p className="text-[10px] md:text-xs text-red-500">{reasonError}</p>
              ) : (
                <p className="text-[10px] md:text-xs text-[#1A1A1A]/50"><Trans>Appears on your public profile</Trans></p>
              )}
              <p className="text-[10px] md:text-xs text-[#1A1A1A]/50">
                {reason.length}/280
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
            <div className="space-y-1 md:space-y-2">
              <Label htmlFor="role" className="text-sm text-[#1A1A1A]/70">
                <Trans>Role <span className="text-[#1A1A1A]/40">(optional)</span></Trans>
              </Label>
              <Input
                id="role"
                type="text"
                placeholder={t`Product Designer`}
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="border-0 border-b-2 border-[#1A1A1A]/40 rounded-none focus-visible:border-[#1A1A1A] focus-visible:ring-0 bg-transparent px-0"
              />
            </div>

            <div className="space-y-1 md:space-y-2">
              <Label htmlFor="linkedin" className="text-sm text-[#1A1A1A]/70">
                <Trans>LinkedIn <span className="text-[#1A1A1A]/40">(optional)</span></Trans>
              </Label>
              <Input
                id="linkedin"
                type="text"
                placeholder="linkedin.com/in/you"
                value={linkedinUrl}
                onChange={(e) => setLinkedinUrl(e.target.value)}
                className="border-0 border-b-2 border-[#1A1A1A]/40 rounded-none focus-visible:border-[#1A1A1A] focus-visible:ring-0 bg-transparent px-0"
              />
            </div>
          </div>
        </div>

        {/* Error Message */}
        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md">
            <p className="text-sm text-red-600">
              {error.message}
              {/* P64: Show Settings link when name field is locked and invalid */}
              {error.requiresSettingsLink && (
                <>
                  {' '}
                  <Trans><Link to="/settings" className="underline font-medium hover:text-red-700">
                    Update it in Settings
                  </Link>{' '}
                  to continue.</Trans>
                </>
              )}
            </p>
          </div>
        )}

        {/* Sign & Seal Button */}
        <div className="space-y-2">
          <Button
            type="submit"
            className="h-auto min-h-10 md:min-h-12 w-full whitespace-normal font-semibold text-base md:text-lg py-2 md:py-1.5 relative overflow-hidden group"
            size="lg"
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <span className="flex items-center justify-center gap-2">
                <BadgeCheckIcon className="w-5 h-5 animate-pulse" />
                <Trans>Signing...</Trans>
              </span>
            ) : (
              <span className="flex items-center justify-center gap-2">
                <PenToolIcon className="w-5 h-5 shrink-0 group-hover:scale-110 transition-transform" />
                <Trans>Sign the Pledge</Trans>
              </span>
            )}
          </Button>
          <TranslatedNote className="text-[#1A1A1A]/60" />

          {/* Helper Text - Combined single line */}
          <p className="text-[10px] md:text-xs text-center text-[#1A1A1A]/60">
            <Trans>By signing, you agree to our{" "}
            <Link to="/terms-of-service" className="underline hover:text-[#1A1A1A]">
              Terms
            </Link>{" "}
            &{" "}
            <Link to="/privacy-policy" className="underline hover:text-[#1A1A1A]">
              Privacy
            </Link></Trans>
            .
          </p>
        </div>
      </div>

      {/* Already Pledged - Outside certificate frame */}
      <div className="text-center pt-2">
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="text-sm text-muted-foreground hover:text-foreground underline"
        >
          <Trans>Already pledged? Log in</Trans>
        </button>
      </div>
      </form>
    </div>
  );
}
