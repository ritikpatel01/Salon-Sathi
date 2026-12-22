import { useCallback, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import api, { ensureCsrfToken, isCurrentSession } from "../api/axios.js";
import { useAuth } from "../context/useAuth.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import { isMissingSalon, readOwnerSetup } from "./onboardingProgress.js";

const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const initialHours = Object.fromEntries(days.map((day) => [day, { open: day !== "sunday", from: "09:00", to: "17:00" }]));
const field = "mt-1 block w-full min-w-0 rounded-lg border border-white/15 bg-[#1a0d25] px-3 py-2.5 text-base text-white focus-visible:outline-2 focus-visible:outline-pink-400";

export default function OwnerOnboarding() {
  const { user } = useAuth();
  const language = ["en", "ne", "hi"].includes(user?.preferredLanguage) ? user.preferredLanguage : "en";
  const message = (key) => t(language, key);
  const [state, setState] = useState({ status: "loading", salon: null });
  const [salonForm, setSalonForm] = useState({ salonName: "", phone: "", email: "", street: "", city: "", state: "", country: "Nepal", postalCode: "", description: "" });
  const [hours, setHours] = useState(initialHours);
  const [serviceForm, setServiceForm] = useState({ name: "", category: "", price: "", duration: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async (signal) => {
    try {
      let salon = null;
      try {
        const response = await api.get("/salons/my-salon", { signal });
        if (signal.aborted || !isCurrentSession(response.config)) return;
        salon = readOwnerSetup(response.data);
      } catch (requestError) {
        if (signal.aborted || (requestError.config && !isCurrentSession(requestError.config))) return;
        if (!isMissingSalon(requestError)) throw requestError;
      }
      if (!signal.aborted) setState({ status: "ready", salon });
    } catch {
      if (!signal.aborted) setState({ status: "error", salon: null });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load, attempt]);

  async function submitSalon(event) {
    event.preventDefault();
    setError("");
    const workingHours = Object.fromEntries(days.map((day) => [day, hours[day].open ? `${hours[day].from}-${hours[day].to}` : ""]));
    if (!Object.values(workingHours).some(Boolean)) return setError(message("onboardingHoursRequired"));
    setSaving(true);
    try {
      await ensureCsrfToken();
      await api.post("/salons", {
        salonName: salonForm.salonName.trim(), description: salonForm.description.trim(), phone: salonForm.phone.trim(),
        email: salonForm.email.trim(), logo: "", address: { street: salonForm.street.trim(), city: salonForm.city.trim(), state: salonForm.state.trim(), country: salonForm.country.trim(), postalCode: salonForm.postalCode.trim() }, workingHours,
      });
      setState((current) => ({ ...current, status: "loading" }));
      setAttempt((value) => value + 1);
    } catch (requestError) {
      if (requestError.response?.status === 409) {
        setAttempt((value) => value + 1);
        setError(message("onboardingAlreadyExists"));
      } else setError(requestError.response?.data?.message || message("onboardingSaveError"));
    } finally { setSaving(false); }
  }

  async function submitService(event) {
    event.preventDefault();
    setError("");
    const price = Number(serviceForm.price);
    const duration = Number(serviceForm.duration);
    if (!Number.isSafeInteger(price) || price < 1 || !Number.isSafeInteger(duration) || duration < 1) return setError(message("onboardingServiceNumbers"));
    setSaving(true);
    try {
      await ensureCsrfToken();
      const { config } = await api.post("/services", { name: serviceForm.name.trim(), category: serviceForm.category.trim(), description: "", price, duration, isAvailable: true });
      if (!isCurrentSession(config)) return;
      setState((current) => ({ ...current, status: "loading" }));
      setAttempt((value) => value + 1);
    } catch (requestError) {
      setError(requestError.response?.data?.message || message("onboardingSaveError"));
    } finally { setSaving(false); }
  }

  if (state.status === "loading") return <main className="grid min-h-screen place-content-center bg-[#09000f] p-6 text-white"><p role="status">{message("onboardingLoading")}</p></main>;
  if (state.status === "error") return <main className="grid min-h-screen place-content-center gap-4 bg-[#09000f] p-6 text-center text-white"><p role="alert">{message("onboardingLoadError")}</p><button className="mx-auto rounded-lg border border-white/20 px-4 py-2" onClick={() => setAttempt((value) => value + 1)}>{message("retry")}</button></main>;
  if (state.salon?.onboardingCompleted) return <Navigate to="/owner/dashboard" replace />;

  return <main className="min-h-screen bg-[#09000f] px-4 py-10 text-white sm:px-6">
    <div className="mx-auto max-w-3xl">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-sm text-pink-300">{message("onboardingLabel")}</p><h1 className="mt-2 text-3xl font-bold">{message("onboardingTitle")}</h1><p className="mt-2 text-sm text-gray-300">{message("onboardingProgress")}: {state.salon ? "2/2" : "0/2"}</p></div>
      </header>
      {error && <p role="alert" className="mb-5 rounded-lg border border-red-400/40 bg-red-950/40 p-3 text-sm">{error}</p>}
      {!state.salon ? <form onSubmit={submitSalon} className="space-y-5 rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7">
        <div><h2 className="text-xl font-semibold">{message("onboardingSalonStep")}</h2><p className="mt-1 text-sm text-gray-400">{message("onboardingSalonHelp")}</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[["salonName", "onboardingSalonName"], ["phone", "onboardingPhone"], ["email", "onboardingEmail"], ["street", "onboardingStreet"], ["city", "onboardingCity"], ["state", "onboardingProvince"], ["country", "onboardingCountry"], ["postalCode", "onboardingPostal"], ["description", "onboardingDescription"]].map(([key, label]) => <label key={key} className={`text-sm text-gray-300 ${key === "description" ? "sm:col-span-2" : ""}`}>{message(label)}<input className={field} required={["salonName", "phone", "street", "city", "country"].includes(key)} type={key === "email" ? "email" : "text"} maxLength={key === "description" ? 1000 : 254} value={salonForm[key]} onChange={(event) => setSalonForm((current) => ({ ...current, [key]: event.target.value }))} /></label>)}
        </div>
        <fieldset className="space-y-3"><legend className="text-sm font-semibold">{message("onboardingHours")}</legend>{days.map((day) => <div key={day} className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-white/10 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-3"><label className="flex min-h-11 items-center gap-2 text-sm capitalize"><input type="checkbox" checked={hours[day].open} onChange={(event) => setHours((current) => ({ ...current, [day]: { ...current[day], open: event.target.checked } }))} />{message(`day_${day}`)}</label><input aria-label={`${message(`day_${day}`)} ${message("onboardingOpens")}`} type="time" className={field} disabled={!hours[day].open} value={hours[day].from} onChange={(event) => setHours((current) => ({ ...current, [day]: { ...current[day], from: event.target.value } }))} /><input aria-label={`${message(`day_${day}`)} ${message("onboardingCloses")}`} type="time" className={field} disabled={!hours[day].open} value={hours[day].to} onChange={(event) => setHours((current) => ({ ...current, [day]: { ...current[day], to: event.target.value } }))} /></div>)}</fieldset>
        <button disabled={saving} className="rounded-lg bg-pink-600 px-5 py-3 text-sm font-semibold disabled:opacity-50">{saving ? message("saving") : message("onboardingSaveSalon")}</button>
      </form> : <form onSubmit={submitService} className="space-y-5 rounded-2xl border border-white/10 bg-[#13091d] p-5 sm:p-7">
        <div><h2 className="text-xl font-semibold">{message("onboardingServiceStep")}</h2><p className="mt-1 text-sm text-gray-400">{message("onboardingServiceHelp")}</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[["name", "onboardingServiceName"], ["category", "onboardingCategory"], ["price", "onboardingPrice"], ["duration", "onboardingDuration"]].map(([key, label]) => <label key={key} className="text-sm text-gray-300">{message(label)}<input className={field} required type={key === "price" || key === "duration" ? "number" : "text"} min={key === "price" || key === "duration" ? 1 : undefined} step="1" value={serviceForm[key]} onChange={(event) => setServiceForm((current) => ({ ...current, [key]: event.target.value }))} /></label>)}
        </div>
        <button disabled={saving} className="rounded-lg bg-pink-600 px-5 py-3 text-sm font-semibold disabled:opacity-50">{saving ? message("saving") : message("onboardingSaveService")}</button>
      </form>}
      <p className="mt-5 text-xs text-gray-500">{message("onboardingResumeNotice")}</p>
    </div>
  </main>;
}
