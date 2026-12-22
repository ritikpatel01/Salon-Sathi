
import { useCallback } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "../context/useAuth.js";
import useRealtimeEvents from "../hooks/useRealtimeEvents.js";

function getRolePath(role) {
  switch (role) {
    case "salonOwner":
      return "/owner/dashboard";
    case "customer":
      return "/customer/dashboard";
    case "staff":
      return "/staff/dashboard";
    default:
      return "/login";
  }
}

function ProtectedRoute({ allowedRoles = [] }) {
  const { user, loading, sessionError, retrySession } = useAuth();
  const onRealtimeEvent = useCallback((event) => {
    window.dispatchEvent(new CustomEvent("salonsathi:realtime-event", { detail: event }));
  }, []);
  useRealtimeEvents(onRealtimeEvent, !loading && !sessionError && ["salonOwner", "staff"].includes(user?.role));

  if (loading) {
    return (
      <div className="min-h-screen bg-[#09000f] text-white flex items-center justify-center">
        <p className="text-gray-300">Checking authentication...</p>
      </div>
    );
  }

  if (sessionError) {
    return (
      <div className="min-h-screen bg-[#09000f] text-white grid content-center justify-items-center gap-4 p-5">
        <p role="alert">{sessionError}</p>
        <button type="button" className="rounded-xl border border-pink-400/60 px-4 py-2" onClick={retrySession}>Retry</button>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={getRolePath(user.role)} replace />;
  }

  return <Outlet />;
}

export default ProtectedRoute;
