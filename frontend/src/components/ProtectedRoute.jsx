import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

export function ProtectedRoute({ allowedRoles, children }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="container">
        <div className="panel">
          <div className="panel-body">Verifying session...</div>
        </div>
      </div>
    );
  }

  if (!user) {
    const fallbackLogin = allowedRoles[0] ? `/login/${allowedRoles[0]}` : '/';
    return <Navigate to={fallbackLogin} replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={`/${user.role}`} replace />;
  }

  return children;
}
