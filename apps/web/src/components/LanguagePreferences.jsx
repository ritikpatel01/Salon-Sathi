import { useRef, useState } from "react";
import { useAuth } from "../context/useAuth.js";
import api, { ensureCsrfToken, isCurrentSession } from "../api/axios.js";
import { dashboardMessage as t, languageOptions } from "../i18n/dashboardMessages.js";

const control = "rounded-lg border border-white/15 bg-[#1a0d25] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400";

export default function LanguagePreferences() {
  const { user, setUser } = useAuth();
  const saved = ["en", "ne", "hi"].includes(user?.preferredLanguage) ? user.preferredLanguage : "en";
  const savedLanguage = useRef(saved);
  const [language, setLanguage] = useState(saved);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [failedChoice, setFailedChoice] = useState("");
  const sequence = useRef(0);
  const queue = useRef(Promise.resolve());

  async function persist(choice) {
    const requestId = ++sequence.current;
    setLanguage(choice);
    setUser((current) => current ? { ...current, preferredLanguage: choice } : current);
    setError("");
    setStatus("");
    setSaving(true);
    queue.current = queue.current.catch(() => {}).then(async () => {
      await ensureCsrfToken();
      const { config } = await api.patch("/auth/me/language", { preferredLanguage: choice });
      if (!isCurrentSession(config)) throw Object.assign(new Error("Your session changed. Please retry."), { config });
      return config;
    });
    try {
      await queue.current;
      if (requestId === sequence.current) {
        savedLanguage.current = choice;
        setUser((current) => current ? { ...current, preferredLanguage: choice } : current);
        setStatus(t(choice, "languageSaved"));
        setFailedChoice("");
      }
    } catch (requestError) {
      if (requestId === sequence.current) {
        setLanguage(savedLanguage.current);
        if (!requestError.config || isCurrentSession(requestError.config)) setUser((current) => current ? { ...current, preferredLanguage: savedLanguage.current } : current);
        setError(t(choice, "languageSaveError"));
        setFailedChoice(choice);
      }
    } finally {
      if (requestId === sequence.current) setSaving(false);
    }
  }

  const message = (key, values) => t(language, key, values);
  return <section className="rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6" aria-labelledby="language-preferences-title">
    <h3 id="language-preferences-title" className="text-xl font-semibold text-white">{message("languagePreferences")}</h3>
    <p className="mt-2 text-sm text-gray-400">{message("selected")}: {languageOptions.find((item) => item.value === language)?.label}</p>
    <div className="mt-5 flex flex-wrap gap-3" role="group" aria-label={message("languagePreferences")}>
      {languageOptions.map((option) => <button key={option.value} type="button" aria-pressed={language === option.value} disabled={saving} onClick={() => void persist(option.value)} className={`${control} ${language === option.value ? "border-pink-400 bg-pink-500/15" : ""}`}>
        {option.label}
      </button>)}
    </div>
    {saving && <p role="status" className="mt-4 text-sm text-gray-300">{message("saving")}</p>}
    {status && <p role="status" className="mt-4 text-sm text-emerald-300">{status}</p>}
    {error && <div className="mt-4 flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-red-300">{error}</p><button type="button" className="text-sm text-pink-200 underline" onClick={() => void persist(failedChoice)}>{message("retry")}</button></div>}
  </section>;
}
