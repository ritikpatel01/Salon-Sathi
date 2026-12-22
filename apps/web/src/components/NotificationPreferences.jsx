import { useCallback, useEffect, useState } from "react";
import api, { ensureCsrfToken } from "../api/axios.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";

const defaults = { appointments: true, inventory: true, security: true };
const preferences = [
  { category: "appointments", label: "appointmentNotifications", help: "Booking confirmations and appointment changes." },
  { category: "inventory", label: "inventoryNotifications", help: "Stock requests, reports, and low-stock alerts." },
  { category: "security", label: "securityNotifications", help: "Important account and sign-in activity." },
];

function BellIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 12h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function LockIcon() {
  return <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5"><rect x="3" y="7" width="10" height="7" rx="2" stroke="currentColor" strokeWidth="1.4" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>;
}

export default function NotificationPreferences({ language = "en" }) {
  const [values, setValues] = useState(defaults);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState(null);
  const message = useCallback((key) => t(language, key), [language]);

  const loadPreferences = useCallback((signal) => {
    setLoading(true);
    setError(null);
    api.get("/auth/me/notification-preferences", { signal })
      .then(({ data }) => {
        if (data?.success && data.preferences) {
          setValues({ ...defaults, ...data.preferences, security: true });
          setLoaded(true);
        } else setError("load");
      })
      .catch(() => { if (!signal?.aborted) setError("load"); })
      .finally(() => { if (!signal?.aborted) setLoading(false); });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/auth/me/notification-preferences", { signal: controller.signal })
      .then(({ data }) => {
        if (data?.success && data.preferences) {
          setValues({ ...defaults, ...data.preferences, security: true });
          setLoaded(true);
        } else setError("load");
      })
      .catch(() => { if (!controller.signal.aborted) setError("load"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadPreferences]);

  const change = async (category, enabled) => {
    const previous = values[category];
    setValues((current) => ({ ...current, [category]: enabled }));
    setSaving(category);
    setError(null);
    try {
      await ensureCsrfToken();
      const { data } = await api.patch("/auth/me/notification-preferences", { [category]: enabled });
      if (!data?.success || !data.preferences) throw new Error("Invalid preferences response");
      setValues({ ...defaults, ...data.preferences, security: true });
    } catch {
      setValues((current) => ({ ...current, [category]: previous }));
      setError("save");
    } finally { setSaving(null); }
  };

  return (
    <section aria-labelledby="staff-notification-preferences" className="self-start rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#1a0e24] to-[#100818] p-5 shadow-[0_18px_50px_rgba(0,0,0,0.22)] sm:p-6 lg:sticky lg:top-6">
      <header className="flex items-start gap-3 border-b border-white/[0.07] pb-5">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-fuchsia-300/10 bg-fuchsia-400/10 text-fuchsia-200"><BellIcon /></span>
        <div>
          <h3 id="staff-notification-preferences" className="font-semibold text-white">{message("notificationPreferences")}</h3>
          <p className="mt-1 text-xs leading-5 text-slate-400">Choose which updates appear in your workspace.</p>
        </div>
      </header>

      {error && <p role="alert" className="mt-4 rounded-xl border border-rose-400/15 bg-rose-400/[0.06] px-3 py-2.5 text-xs leading-5 text-rose-200">{message(error === "load" ? "notificationPreferenceLoadError" : "notificationPreferenceError")}</p>}

      <div className="divide-y divide-white/[0.06]">
        {preferences.map(({ category, label, help }) => (
          <div key={category} className="flex items-center justify-between gap-4 py-4 first:pt-5 last:pb-4">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-100">{category === "security" ? "Security alerts" : message(label)}</p>
              <p className="mt-1 text-xs leading-5 text-slate-400">{help}</p>
            </div>
            {category === "security" ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-violet-300/15 bg-violet-300/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-violet-200"><LockIcon /> Always on</span>
            ) : (
              <label className="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center">
                <input
                  type="checkbox"
                  role="switch"
                  className="peer sr-only"
                  checked={values[category]}
                  disabled={loading || Boolean(saving) || !loaded}
                  onChange={(event) => void change(category, event.target.checked)}
                  aria-label={message(label)}
                />
                <span aria-hidden="true" className="absolute inset-0 rounded-full border border-white/10 bg-slate-700/70 transition-colors duration-200 peer-checked:border-fuchsia-300/30 peer-checked:bg-gradient-to-r peer-checked:from-violet-600 peer-checked:to-fuchsia-500 peer-focus-visible:ring-2 peer-focus-visible:ring-fuchsia-300/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#160c20] peer-disabled:cursor-not-allowed peer-disabled:opacity-50" />
                <span aria-hidden="true" className="absolute left-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-5" />
              </label>
            )}
          </div>
        ))}
      </div>

      <p className="border-t border-white/[0.07] pt-4 text-xs leading-5 text-slate-500">{message("notificationPreferenceHelp")}</p>
      {error === "load" && <button type="button" onClick={() => loadPreferences()} className="mt-4 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-fuchsia-300/30 hover:bg-white/[0.03]">{message("retry")}</button>}
    </section>
  );
}
