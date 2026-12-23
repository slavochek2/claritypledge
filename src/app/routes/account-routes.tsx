/**
 * @file account-routes.tsx
 * @description The person's own settings, Support (P1555), and the public page that stops emails (P1815). Their own module because
 * App.tsx is over its size limit and may not grow; App.tsx renders `{accountRoutes(LazyRoute)}` inside its <Routes>
 * (the code-routes.tsx pattern). /settings is a redirect root, so p1223-redirect-allowlist.test.ts reads this file.
 */
import { lazy, type ComponentType, type ReactNode } from 'react';
import { Route } from 'react-router-dom';
import { ClarityLandingLayout } from '@/app/layouts/clarity-landing-layout';

const SettingsPage = lazy(() => import('@/app/pages/settings-page').then((m) => ({ default: m.SettingsPage })));
const UsagePage = lazy(() => import('@/app/pages/usage-page').then((m) => ({ default: m.UsagePage })));
const EmailStopPage = lazy(() => import('@/app/pages/email-stop-page').then((m) => ({ default: m.EmailStopPage })));
const SupportPage = lazy(() => import('@/app/pages/support-page').then((m) => ({ default: m.SupportPage })));
const AdminSupportPage = lazy(() => import('@/app/pages/admin-support-page').then((m) => ({ default: m.AdminSupportPage })));

type LazyRouteComponent = ComponentType<{ children: ReactNode }>;

export function accountRoutes(LazyRoute: LazyRouteComponent) {
  return (
    <>
      <Route
        path="/settings"
        element={
          <ClarityLandingLayout surface="product">
            <LazyRoute>
              <SettingsPage />
            </LazyRoute>
          </ClarityLandingLayout>
        }
      />

      {/* P1892: the plan and what is used of it this month */}
      <Route path="/settings/usage" element={<ClarityLandingLayout surface="product"><LazyRoute><UsagePage /></LazyRoute></ClarityLandingLayout>} />

      {/* P1815: unsubscribe / choose emails, from the link in a notification email (public, no sign-in) */}
      <Route
        path="/emails/stop"
        element={
          <ClarityLandingLayout surface="public">
            <LazyRoute>
              <EmailStopPage />
            </LazyRoute>
          </ClarityLandingLayout>
        }
      />

      {/* P1555: ClarityPledge Support, and the team's view of it. Both are gated in Postgres; everyone else gets NotFound. */}
      <Route path="/support" element={<ClarityLandingLayout surface="product"><LazyRoute><SupportPage /></LazyRoute></ClarityLandingLayout>} />
      <Route path="/admin/support" element={<ClarityLandingLayout surface="product"><LazyRoute><AdminSupportPage /></LazyRoute></ClarityLandingLayout>} />
    </>
  );
}
