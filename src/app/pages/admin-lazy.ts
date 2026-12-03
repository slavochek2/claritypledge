/** @file admin-lazy.ts - the founder-only pages, each loaded only when opened. */
import { lazy } from "react";

export const AdminReportsPage = lazy(() => import("@/app/pages/admin-reports-page").then(m => ({ default: m.AdminReportsPage })));
export const AdminUsersPage = lazy(() => import("@/app/pages/admin-users-page").then(m => ({ default: m.AdminUsersPage })));
export const AdminTopicsPage = lazy(() => import("@/app/pages/admin-topics-page").then(m => ({ default: m.AdminTopicsPage })));
