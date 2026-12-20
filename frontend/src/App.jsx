import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { PortalHeader } from './components/PortalHeader.jsx';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { HomePage } from './pages/HomePage.jsx';

const WorkerLoginPage = lazy(() =>
  import('./pages/WorkerLoginPage.jsx').then((m) => ({ default: m.WorkerLoginPage }))
);
const SupervisorLoginPage = lazy(() =>
  import('./pages/SupervisorLoginPage.jsx').then((m) => ({ default: m.SupervisorLoginPage }))
);
const HrLoginPage = lazy(() =>
  import('./pages/HrLoginPage.jsx').then((m) => ({ default: m.HrLoginPage }))
);
const WorkerPortalPage = lazy(() =>
  import('./pages/WorkerPortalPage.jsx').then((m) => ({ default: m.WorkerPortalPage }))
);
const SupervisorPortalPage = lazy(() =>
  import('./pages/SupervisorPortalPage.jsx').then((m) => ({ default: m.SupervisorPortalPage }))
);
const HrPortalPage = lazy(() =>
  import('./pages/HrPortalPage.jsx').then((m) => ({ default: m.HrPortalPage }))
);

function RouteFallback() {
  return (
    <div className="container">
      <div className="panel">
        <div className="panel-body">Loading portal module...</div>
      </div>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <PortalHeader />
        <Suspense fallback={<RouteFallback />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/login/worker" element={<WorkerLoginPage />} />
            <Route path="/login/supervisor" element={<SupervisorLoginPage />} />
            <Route path="/login/hr" element={<HrLoginPage />} />

            <Route
              path="/worker"
              element={
                <ProtectedRoute allowedRoles={['worker']}>
                  <WorkerPortalPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/supervisor"
              element={
                <ProtectedRoute allowedRoles={['supervisor']}>
                  <SupervisorPortalPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/hr"
              element={
                <ProtectedRoute allowedRoles={['hr']}>
                  <HrPortalPage />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
