import { Link } from 'react-router-dom';

/** The terms, shown wherever a button can create an account. Pressing that button is the answer (P1781). */
export function SignupTermsLine({ className = '' }: { className?: string }) {
  return (
    <p className={`text-sm text-muted-foreground text-center ${className}`} data-testid="signup-terms-line">
      By creating an account, you agree to our{' '}
      <Link to="/terms-of-service" className="text-blue-600 hover:underline">Terms</Link>. Read our{' '}
      <Link to="/privacy-policy" className="text-blue-600 hover:underline">Privacy Policy</Link>.
    </p>
  );
}
