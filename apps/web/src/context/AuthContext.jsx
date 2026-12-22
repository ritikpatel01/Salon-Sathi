import { useCallback, useEffect, useRef, useState } from "react";
import api, { ensureCsrfToken, isCurrentSession, isSessionDenial, onSessionDenied } from "../api/axios.js";
import { initializeAuthenticatedCsrf } from "./authInitialization.js";
import AuthContext from "./AuthContext.js";

export function AuthProvider({ children }) {
  const [user, setCurrentUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const revision = useRef(0);
  const pendingCheck = useRef(null);

  const setUser = useCallback((nextUser) => {
    revision.current += 1;
    pendingCheck.current = null;
    setCurrentUser((currentUser) => typeof nextUser === "function" ? nextUser(currentUser) : nextUser);
    setSessionError("");
    setLoading(false);
  }, []);

  const refreshUser = useCallback(() => {
    if (pendingCheck.current) return pendingCheck.current;
    const checkRevision = revision.current;
    const check = initializeAuthenticatedCsrf(async () => {
      const response = await api.get("/auth/me", { timeout: 10_000 });
      if (revision.current !== checkRevision || !isCurrentSession(response.config)) return null;
      return response.data.user;
    }, ensureCsrfToken).then((currentUser) => {
      if (revision.current === checkRevision) {
        setCurrentUser(currentUser);
        setSessionError("");
      }
      return currentUser;
    }).catch((error) => {
      if (revision.current !== checkRevision) return null;
      if (isSessionDenial(error) || error.response?.status === 401) {
        setUser(null);
        return null;
      }
      setSessionError("Unable to verify your session. Please check your connection and retry.");
      throw error;
    }).finally(() => {
      if (pendingCheck.current === check) {
        pendingCheck.current = null;
        setLoading(false);
      }
    });
    pendingCheck.current = check;
    return check;
  }, [setUser]);

  const retrySession = useCallback(() => {
    void refreshUser().catch(() => {});
  }, [refreshUser]);

  useEffect(() => {
    const unsubscribe = onSessionDenied(() => setUser(null));
    retrySession();
    return unsubscribe;
  }, [retrySession, setUser]);

  const hasSession = Boolean(user);
  useEffect(() => {
    if (!hasSession) return undefined;
    const checkVisibleSession = () => {
      if (document.visibilityState === "visible") retrySession();
    };
    const interval = window.setInterval(checkVisibleSession, 30_000);
    window.addEventListener("focus", checkVisibleSession);
    document.addEventListener("visibilitychange", checkVisibleSession);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", checkVisibleSession);
      document.removeEventListener("visibilitychange", checkVisibleSession);
    };
  }, [hasSession, retrySession]);

  const logout = async () => {
    const currentRevision = revision.current;
    await ensureCsrfToken();
    if (revision.current !== currentRevision) return;
    await api.post("/auth/logout", undefined, { timeout: 10_000 });
    if (revision.current === currentRevision) setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, setUser, loading, sessionError, retrySession, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
