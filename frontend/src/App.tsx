import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from './lib/auth';
import { api } from './lib/api';
import { AppShell } from './components/AppShell';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { FilesPage } from './pages/FilesPage';
import { ApiKeysPage } from './pages/ApiKeysPage';
import { UsersPage } from './pages/UsersPage';
import { SettingsPage } from './pages/SettingsPage';
import { AuditPage } from './pages/AuditPage';
import { DocsPage } from './pages/DocsPage';
import { SetupPage } from './pages/SetupPage';
import { StatusPage } from './pages/StatusPage';
import { EmptyState, Spinner } from './components/ui';
import { Shield } from 'lucide-react';

function LoadingScreen() {
  const { t } = useTranslation();
  return (
    <div className="loading-screen">
      <div className="col" style={{ alignItems: 'center', gap: 14 }}>
        <div className="loading-mark" />
        <span className="tiny muted">{t('Loading Vaultline …')}</span>
      </div>
    </div>
  );
}

function ScrollToTop() {
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location.pathname, location.hash]);
  return null;
}

function AuthGate() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <LoadingScreen />;
  if (!user) {
    return <Navigate to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  return <Outlet />;
}

function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  const { t } = useTranslation();
  if (!isAdmin) {
    return <EmptyState icon={<Shield />} title={t('No permission')} description={t('This page is reserved for administrators.')} />;
  }
  return <>{children}</>;
}

function ShellLayout() {
  const { isAdmin } = useAuth();
  const location = useLocation();
  const site = useQuery({ queryKey: ['site'], queryFn: api.site, staleTime: 5 * 60_000 });

  if (isAdmin && site.data && !site.data.setupCompleted && location.pathname !== '/setup') {
    return <Navigate to="/setup" replace />;
  }

  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

function NotFound() {
  const { t } = useTranslation();
  return <EmptyState icon={<Spinner size={18} />} title={t('Page not found')} description={t('The requested route does not exist.')} />;
}

export function App() {
  const { user, loading } = useAuth();
  return (
    <>
      <ScrollToTop />
      <Routes>
      <Route path="/status" element={<StatusPage />} />
      <Route path="/login" element={loading ? <LoadingScreen /> : user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route element={<AuthGate />}>
        <Route
          path="/setup"
          element={
            <AdminOnly>
              <SetupPage />
            </AdminOnly>
          }
        />
        <Route element={<ShellLayout />}>
          <Route index element={<DashboardPage />} />
          <Route path="/dateien" element={<FilesPage />} />
          <Route path="/api-keys" element={<ApiKeysPage />} />
          <Route path="/aktivitaet" element={<AuditPage />} />
          <Route path="/doku" element={<DocsPage />} />
          <Route
            path="/benutzer"
            element={
              <AdminOnly>
                <UsersPage />
              </AdminOnly>
            }
          />
          <Route
            path="/einstellungen"
            element={
              <AdminOnly>
                <SettingsPage />
              </AdminOnly>
            }
          />
          <Route
            path="*"
            element={<NotFound />}
          />
        </Route>
      </Route>
      </Routes>
    </>
  );
}
