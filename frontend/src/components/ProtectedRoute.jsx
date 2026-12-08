import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { Loading } from './ui.jsx';

/**
 * Hides pages from users who are not logged in or have the wrong role.
 *
 * This is for user experience only. The real protection is on the server:
 * every API call checks the session and role again, so changing this code in
 * the browser grants nothing.
 */
export default function ProtectedRoute({ roles }) {
  const { user, status } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <Loading label="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="py-16 text-center">
        <h1 className="text-xl font-semibold">You do not have access to this page</h1>
        <p className="mt-2 text-sm text-slate-600">It is available to {roles.map((r) => r.toLowerCase()).join(' and ')} accounts.</p>
      </div>
    );
  }
  return <Outlet />;
}
