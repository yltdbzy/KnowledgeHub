import React from 'react';
import { BrowserRouter as Router, useRoutes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import IntersectObserver from '@/components/common/IntersectObserver';
import { RouteGuard } from '@/components/common/RouteGuard';
import { Toaster } from '@/components/ui/sonner';
import { AuthProvider } from '@/contexts/AuthContext';

import { routes } from './routes';

export function AppRoutes() {
  return useRoutes(routes);
}

const App: React.FC = () => {
  return (
    <Router>
      <AuthProvider>
        <RouteGuard>
          <IntersectObserver />
          <AppShell>
            <AppRoutes />
          </AppShell>
          <Toaster />
        </RouteGuard>
      </AuthProvider>
    </Router>
  );
};

export default App;
