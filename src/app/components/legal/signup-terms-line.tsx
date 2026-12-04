import { Link } from 'react-router-dom';

/** The terms, shown wherever a button can create an account. Pressing that button is the answer (P1781). */
export function SignupTermsLine({ className = '' }: { className?: string }) {
  return (
    <p className={`text-sm text-muted-foreground text-center ${className}`} data-testid="signup-terms-line">
      By creating an account, you agree to our{' '}
      <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Terms</Link>. Read our{' '}
      <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-blue-600 underline">Privacy Policy</Link>.
    </p>
  );
}
