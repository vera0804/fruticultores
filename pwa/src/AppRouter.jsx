import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.jsx';
import { canManageExpenses, canViewOrganization, isTenantAdmin } from './layouts/dashboardMenuData.js';
import { adminMustAcceptTerms, postLoginPath } from './utils/contractGate.js';
import { isSessionProfileComplete } from './utils/sessionProfile.js';
import { resolveAppRole } from './utils/userRole.js';
import OnlineOnlyRoute from './components/OnlineOnlyRoute.jsx';

const Login = lazy(() => import('./pages/Login.jsx'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword.jsx'));
const ResetPassword = lazy(() => import('./pages/ResetPassword.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const SuperadminClientsPage = lazy(() => import('./pages/SuperadminClientsPage.jsx'));
const SuperadminClientDetailPage = lazy(() => import('./pages/SuperadminClientDetailPage.jsx'));
const SuperadminPlansPage = lazy(() => import('./pages/SuperadminPlansPage.jsx'));
const SuperadminJobPositionsPage = lazy(() => import('./pages/SuperadminJobPositionsPage.jsx'));
const AssetAdminRoutes = lazy(() => import('./pages/assets/AssetAdminRoutes.jsx'));
const AssetCategoriesRoutes = lazy(() => import('./pages/settings/AssetCategoriesRoutes.jsx'));
const ExpenseCategoriesRoutes = lazy(() => import('./pages/settings/ExpenseCategoriesRoutes.jsx'));
const ExpensesRoutes = lazy(() => import('./pages/expenses/ExpensesRoutes.jsx'));
const UsersSettingsRoutes = lazy(() => import('./pages/settings/UsersSettingsRoutes.jsx'));
const ChangePasswordSettingsRoutes = lazy(() => import('./pages/settings/ChangePasswordSettingsRoutes.jsx'));
const StatsRoutes = lazy(() => import('./pages/stats/StatsRoutes.jsx'));
const ContractTermsPage = lazy(() => import('./pages/ContractTermsPage.jsx'));

function RouteFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-green-950/5 text-green-900">
      <p className="text-sm">Cargando…</p>
    </div>
  );
}

function ProtectedRoute({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) {
    return <RouteFallback />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!isSessionProfileComplete(user)) {
    return <Navigate to="/login" replace state={{ sessionInvalid: true }} />;
  }
  if (user.isSuperadmin && user.needsTenantSelection) {
    const p = location.pathname;
    if (!p.startsWith('/superadmin') && !p.startsWith('/settings/change-password')) {
      return <Navigate to="/superadmin/clients" replace />;
    }
  }
  if (adminMustAcceptTerms(user)) {
    const p = location.pathname;
    if (p !== '/admin/terminos') {
      return <Navigate to="/admin/terminos" replace />;
    }
  }
  return children;
}

/** Ruta de términos: solo exige sesión admin; no redirige lejos si el perfil local está desincronizado. */
function ContractTermsRoute({ children }) {
  const { user, ready } = useAuth();
  if (!ready) {
    return <RouteFallback />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!isSessionProfileComplete(user)) {
    return <Navigate to="/login" replace state={{ sessionInvalid: true }} />;
  }
  if (resolveAppRole(user) !== 'admin') {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

function GastosModuleRoute({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <RouteFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (!canManageExpenses(user)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

function TenantAdminRoute({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <RouteFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (!isTenantAdmin(user)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

function AdminOnlyRoute({ children }) {
  const { user, ready } = useAuth();
  if (!ready) return <RouteFallback />;
  if (!user) return <Navigate to="/login" replace />;
  if (!canViewOrganization(user)) {
    return <Navigate to="/dashboard" replace />;
  }
  return children;
}

export default function AppRouter() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/olvidaste-contrasena" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route
          path="/superadmin/clients"
          element={
            <ProtectedRoute>
              <OnlineOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <SuperadminClientsPage />
                </Suspense>
              </OnlineOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/superadmin/clients/:id"
          element={
            <ProtectedRoute>
              <OnlineOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <SuperadminClientDetailPage />
                </Suspense>
              </OnlineOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/superadmin/plans"
          element={
            <ProtectedRoute>
              <OnlineOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <SuperadminPlansPage />
                </Suspense>
              </OnlineOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/superadmin/job-positions"
          element={
            <ProtectedRoute>
              <OnlineOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <SuperadminJobPositionsPage />
                </Suspense>
              </OnlineOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Dashboard />
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/assets/*"
          element={
            <ProtectedRoute>
              <AdminOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <AssetAdminRoutes />
                </Suspense>
              </AdminOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/asset-categories/*"
          element={
            <ProtectedRoute>
              <TenantAdminRoute>
                <OnlineOnlyRoute>
                  <Suspense fallback={<RouteFallback />}>
                    <AssetCategoriesRoutes />
                  </Suspense>
                </OnlineOnlyRoute>
              </TenantAdminRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/users/*"
          element={
            <ProtectedRoute>
              <TenantAdminRoute>
                <OnlineOnlyRoute>
                  <Suspense fallback={<RouteFallback />}>
                    <UsersSettingsRoutes />
                  </Suspense>
                </OnlineOnlyRoute>
              </TenantAdminRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/expense-categories/*"
          element={
            <ProtectedRoute>
              <TenantAdminRoute>
                <OnlineOnlyRoute>
                  <Suspense fallback={<RouteFallback />}>
                    <ExpenseCategoriesRoutes />
                  </Suspense>
                </OnlineOnlyRoute>
              </TenantAdminRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings/change-password"
          element={
            <ProtectedRoute>
              <Suspense fallback={<RouteFallback />}>
                <ChangePasswordSettingsRoutes />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/expenses/*"
          element={
            <ProtectedRoute>
              <GastosModuleRoute>
                <Suspense fallback={<RouteFallback />}>
                  <ExpensesRoutes />
                </Suspense>
              </GastosModuleRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/stats/*"
          element={
            <ProtectedRoute>
              <AdminOnlyRoute>
                <Suspense fallback={<RouteFallback />}>
                  <StatsRoutes />
                </Suspense>
              </AdminOnlyRoute>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/terminos"
          element={
            <ContractTermsRoute>
              <Suspense fallback={<RouteFallback />}>
                <ContractTermsPage />
              </Suspense>
            </ContractTermsRoute>
          }
        />
        <Route path="/admin/*" element={<Placeholder title="Panel administración" />} />
        <Route path="/piloto/*" element={<Placeholder title="Panel piloto" />} />
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </Suspense>
  );
}

function Placeholder({ title }) {
  return (
    <div className="min-h-screen bg-amber-50 p-6 text-green-950">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-green-900/80">Ruta provisional hasta conectar layouts reales.</p>
    </div>
  );
}
