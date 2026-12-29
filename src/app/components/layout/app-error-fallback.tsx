import { Trans } from "@lingui/react/macro";
import { useLanguage } from "@/i18n/use-language";

// Renders OUTSIDE Router context (Sentry.ErrorBoundary wraps Router)
// so it cannot use any router hooks like useLocation, useNavigate, etc.
export function AppErrorFallback() {
  useLanguage();
  return (
    <div className="min-h-screen bg-background text-foreground" data-testid="app-error">
      <div className="flex flex-col items-center justify-center min-h-[50vh] px-4 text-center">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">
          <Trans>Something went wrong</Trans>
        </h1>
        <p className="text-gray-600 mb-6">
          <Trans>We're sorry, but something unexpected happened. Please try refreshing the page.</Trans>
        </p>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
        >
          <Trans>Refresh Page</Trans>
        </button>
      </div>
    </div>
  );
}
