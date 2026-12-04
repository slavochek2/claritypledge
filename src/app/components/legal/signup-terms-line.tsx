import { Link } from 'react-router-dom';

/** The terms, shown wherever a button can create an account. Pressing that button is the answer (P1781).
 * `continuing` is for pages that also serve existing accounts (login, contact code, live join),
 * where Google can still create one but "creating an account" misreads for a returning user. */
export function SignupTermsLine({ className = '', verb = 'signup' }: { className?: string; verb?: 'signup' | 'continuing' }) {
  return (
    <p className={`text-sm text-muted-foreground text-center ${className}`} data-testid="signup-terms-line">
      {verb === 'continuing' ? 'By continuing' : 'By creating an account'}, you agree to our{' '}
      <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Terms</Link>. Read our{' '}
      <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Privacy Policy</Link>.
    </p>
  );
}
