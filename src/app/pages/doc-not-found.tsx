import { Link } from 'react-router-dom';
import { ARTIFACTS_LETTERS_DRAFTS } from '@/app/pages/artifacts/legacy-redirect-targets';

export function DocNotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4">
      <div className="text-center space-y-4">
        <p className="text-muted-foreground">
          This doc doesn&apos;t exist or you don&apos;t have access.
        </p>
        <Link
          to={ARTIFACTS_LETTERS_DRAFTS}
          className="text-blue-600 hover:underline text-sm font-medium"
        >
          Back to Letters
        </Link>
      </div>
    </main>
  );
}
