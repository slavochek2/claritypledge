import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { Link } from 'react-router-dom';

/** The terms, shown wherever a button can create an account. Pressing that button is the answer (P1781).
 * `continuing` is for pages that also serve existing accounts (login, contact code, live join),
 * where Google can still create one but "creating an account" misreads for a returning user.
 * `joining` is a meeting's door (P1809 D13). */
export function SignupTermsLine({ className = '', verb = 'signup' }: { className?: string; verb?: 'signup' | 'continuing' | 'joining' }) {
  useLanguage();
  return (
    <p className={`text-sm text-muted-foreground text-center ${className}`} data-testid="signup-terms-line">
      {verb === 'signup' && (
        <Trans>By creating an account, you agree to our{' '}
        <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Terms</Link>. Read our{' '}
        <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Privacy Policy</Link>.</Trans>
      )}
      {verb === 'continuing' && (
        <Trans>By continuing, you agree to our{' '}
        <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Terms</Link>. Read our{' '}
        <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Privacy Policy</Link>.</Trans>
      )}
      {verb === 'joining' && (
        <Trans>By joining, you agree to our{' '}
        <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Terms</Link>. Read our{' '}
        <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Privacy Policy</Link>.</Trans>
      )}
    </p>
  );
}
