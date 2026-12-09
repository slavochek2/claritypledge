/**
 * @file sign-in-routes.tsx
 * @description P1762's /demo-login, the sign-in page for Google's app reviewers. App.tsx renders
 * `{signInRoutes(LazyRoute)}` beside its /login route inside its <Routes>; React Router reads the routes of a Fragment.
 */
import { lazy } from 'react';
import { Route } from 'react-router-dom';
import { ClarityLandingLayout } from '@/app/layouts/clarity-landing-layout';
import type { ComponentType, ReactNode } from 'react';

type LazyRouteComponent = ComponentType<{ children: ReactNode }>;

const DemoLoginPage = lazy(() => import("@/app/pages/demo-login-page").then(m => ({ default: m.DemoLoginPage })));

export function signInRoutes(LazyRoute: LazyRouteComponent) {
  return (
    <>
      {/* PROD-REACHABLE: P1762 reviewers' sign-in; protected by the password, not by being hidden. */}
      <Route path="/demo-login" element={<ClarityLandingLayout surface="public"><LazyRoute><DemoLoginPage /></LazyRoute></ClarityLandingLayout>} />
    </>
  );
}
