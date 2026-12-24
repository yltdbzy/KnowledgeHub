import { matchPath, matchRoutes, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { routes } from '@/routes';

interface RouteGuardProps {
  children: React.ReactNode;
}

const SYSTEM_PUBLIC_ROUTES = ['/login', '/403', '/404'];

function pageAccess(pathname: string) {
  const matches = matchRoutes(routes, pathname);
  if (!matches) return { isPublic: false, isStatic: false };

  const page = matches[matches.length - 1].route;
  // A parameter or catch-all matching /login is not a registered login page.
  const isStatic = matches.every(({ route }) => !/[:*?]/.test(route.path));
  const systemPage = isStatic && SYSTEM_PUBLIC_ROUTES.some(path => matchPath(path, pathname));
  return { isPublic: page.public === true || systemPage, isStatic };
}

export function RouteGuard({ children }: RouteGuardProps) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (!user && !pageAccess(location.pathname).isPublic) {
    // Multi-portal apps can use a public landing page as their role chooser.
    const entry = ['/login', '/'].find(path => {
      const { isPublic, isStatic } = pageAccess(path);
      return isPublic && isStatic;
    });
    if (!entry) return <p role="alert">登录入口未配置，请联系管理员。</p>;
    return <Navigate to={entry} state={{ from: location.pathname }} replace />;
  }

  return <>{children}</>;
}
