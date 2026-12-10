import { lazy, type ComponentType, type ReactNode } from 'react';
import { Route } from 'react-router-dom';
import { ClarityLandingLayout } from '@/app/layouts/clarity-landing-layout';

const ShortMeetingRedirect = lazy(() => import('@/app/prototypes/events/components/ShortMeetingRedirect').then((m) => ({ default: m.ShortMeetingRedirect })));
const RoundtableRedirect = lazy(() => import('@/app/pages/roundtable-redirect').then((m) => ({ default: m.RoundtableRedirect })));
const EventArrivingPage = lazy(() => import('@/app/prototypes/events/arrival/EventArrivingPage').then((m) => ({ default: m.EventArrivingPage })));

export function renderEventRoomRoutes(LazyRoute: ComponentType<{ children: ReactNode }>) {
  return (
    <>
      <Route path="/roundtable" element={<LazyRoute><RoundtableRedirect /></LazyRoute>} />
      <Route path="/m/:id" element={<LazyRoute><ShortMeetingRedirect /></LazyRoute>} />
      <Route path="/events/:slug/arriving" element={<ClarityLandingLayout surface="product" compact roomShell><LazyRoute><EventArrivingPage /></LazyRoute></ClarityLandingLayout>} />
    </>
  );
}
