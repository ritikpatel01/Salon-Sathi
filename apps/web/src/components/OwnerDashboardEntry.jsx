import { useCallback, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import api, { isCurrentSession } from "../api/axios.js";
import { useAuth } from "../context/useAuth.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import { isMissingSalon, readOwnerSetup } from "../pages/onboardingProgress.js";

export default function OwnerDashboardEntry({ children }) {
  const { user } = useAuth();
  return <OwnerSetupGate key={user?.id}>{children}</OwnerSetupGate>;
}

function OwnerSetupGate({ children }) {
  const [state, setState] = useState({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const checkSetup = useCallback(async (signal) => {
    try {
      const { data, config } = await api.get("/salons/my-salon", { signal });
      if (signal.aborted || !isCurrentSession(config)) return;
      const salon = readOwnerSetup(data);
      setState({ status: salon.onboardingCompleted ? "ready" : "incomplete" });
    } catch (error) {
      if (signal.aborted || (error.config && !isCurrentSession(error.config))) return;
      if (isMissingSalon(error)) setState({ status: "incomplete" });
      else setState({ status: "error" });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => checkSetup(controller.signal));
    return () => controller.abort();
  }, [checkSetup, attempt]);

  if (state.status === "ready") return children;
  if (state.status === "incomplete") return <Navigate to="/owner/onboarding" replace />;
  if (state.status === "error") return (
    <main className="grid min-h-screen place-content-center gap-4 bg-[#09000f] p-6 text-center text-white">
      <p role="alert">{t("en", "onboardingLoadError")}</p>
      <button type="button" className="mx-auto rounded-lg border border-white/20 px-4 py-2" onClick={() => setAttempt((value) => value + 1)}>{t("en", "retry")}</button>
    </main>
  );
  return <main className="grid min-h-screen place-content-center bg-[#09000f] p-6 text-white"><p role="status">{t("en", "onboardingLoading")}</p></main>;
}
