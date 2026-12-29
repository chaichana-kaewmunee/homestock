import type { ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import type { HouseholdRole } from "@homestock/shared";
import { AppLayout } from "./components/layout/AppLayout";
import { Button, EmptyState } from "./components/ui/index";
import {
  ForgotPasswordPage,
  LoginPage,
  ProfilePage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from "./features/auth/AuthPages";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { CategoriesPage } from "./features/categories/CategoriesPage";
import { DashboardPage } from "./features/dashboard/DashboardPage";
import {
  HouseholdSettingsPage,
  MembersPage,
} from "./features/households/HouseholdManagementPages";
import { HouseholdOnboardingPage } from "./features/households/HouseholdOnboardingPage";
import { MovementsPage } from "./features/inventory-movements/MovementsPage";
import { InventoryDetailPage } from "./features/inventory/InventoryDetailPage";
import { InventoryFormPage } from "./features/inventory/InventoryFormPage";
import { InventoryListPage } from "./features/inventory/InventoryListPage";
import { NotificationsPage } from "./features/notifications/NotificationsPage";
import { ShoppingListPage } from "./features/shopping-list/ShoppingListPage";
import { AppProvider, useApp } from "./lib/context";
import { useI18n } from "./lib/i18n";

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, authLoading } = useApp();
  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-stone-500">
        Loading HomeStock...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function RoleRoute({
  allowed,
  children,
}: {
  allowed: readonly HouseholdRole[];
  children: ReactNode;
}) {
  const { activeHousehold } = useApp();
  const { t } = useI18n();
  if (!activeHousehold || !allowed.includes(activeHousehold.role)) {
    return (
      <EmptyState
        title={t("common.accessDenied")}
        description="You do not have permission to view this page in the active household. Contact an owner or admin if you need access."
        action={
          <Link to="/">
            <Button variant="secondary">{t("common.backToDashboard")}</Button>
          </Link>
        }
      />
    );
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route
        path="/households"
        element={
          <ProtectedRoute>
            <HouseholdOnboardingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/households/accept-invite"
        element={
          <ProtectedRoute>
            <HouseholdOnboardingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/*"
        element={
          <ProtectedRoute>
            <AppLayout>
              <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/inventory" element={<InventoryListPage />} />
                <Route path="/inventory/new" element={<InventoryFormPage />} />
                <Route path="/inventory/:itemId" element={<InventoryDetailPage />} />
                <Route path="/inventory/:itemId/edit" element={<InventoryFormPage />} />
                <Route path="/calendar" element={<CalendarPage />} />
                <Route path="/movements" element={<MovementsPage />} />
                <Route
                  path="/categories"
                  element={
                    <RoleRoute allowed={["owner", "admin"]}>
                      <CategoriesPage />
                    </RoleRoute>
                  }
                />
                <Route path="/notifications" element={<NotificationsPage />} />
                <Route path="/shopping-list" element={<ShoppingListPage />} />
                <Route path="/members" element={<MembersPage />} />
                <Route
                  path="/settings"
                  element={
                    <RoleRoute allowed={["owner", "admin"]}>
                      <HouseholdSettingsPage />
                    </RoleRoute>
                  }
                />
                <Route path="/profile" element={<ProfilePage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AppLayout>
          </ProtectedRoute>
        }
      />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </BrowserRouter>
  );
}
