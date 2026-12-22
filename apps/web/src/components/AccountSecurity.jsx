import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/useAuth.js";
import api, { ensureCsrfToken } from "../api/axios.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";
import { exceedsPasswordByteLimit } from "../context/passwordPolicy.js";

const field = "mt-1.5 block w-full rounded-lg border border-white/15 bg-[#1a0d25] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400";
const labels = { en: "en", ne: "ne", hi: "hi" };

export default function AccountSecurity() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const language = labels[user?.preferredLanguage] || "en";
  const message = (key, values) => t(language, key, values);
  const [values, setValues] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [visible, setVisible] = useState({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!values.currentPassword) return setError(message("currentPasswordRequired"));
    if (values.newPassword !== values.confirmPassword) return setError(message("passwordMismatch"));
    if (values.newPassword.length < 8 || exceedsPasswordByteLimit(values.newPassword)) return setError(message("passwordGuidance"));
    setSaving(true);
    try {
      await ensureCsrfToken();
      await api.post("/auth/change-password", values);
      setValues({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setSuccess(message("passwordChanged"));
      try { await logout(); } catch { /* The password change already invalidated this session. */ }
      navigate("/login", { replace: true, state: { notice: message("passwordChanged") } });
    } catch (requestError) {
      setError(requestError.response?.data?.code === "CURRENT_PASSWORD_INVALID"
        ? requestError.response.data.message
        : requestError.response?.status === 401 ? "Your session expired. Please sign in again." : message("passwordFailure"));
    } finally {
      setSaving(false);
    }
  }

  const info = [["name", user?.name], ["email", user?.email], ["accountStatus", user?.isActive ? message("active") : message("inactive")], ...(user?.createdAt ? [["created", new Date(user.createdAt).toLocaleDateString(language)]] : [])];
  return <div className="space-y-4">
    <section className="rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6" aria-labelledby="account-information-title">
      <h3 id="account-information-title" className="text-xl font-semibold text-white">{message("accountSettings")}</h3>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">{info.map(([key, value]) => <div key={key}><dt className="text-xs uppercase tracking-wide text-gray-400">{message(key)}</dt><dd className="mt-1 break-words text-sm text-white">{value}</dd></div>)}</dl>
    </section>
    <form className="rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6" onSubmit={submit}>
      <h4 className="text-lg font-semibold text-white">{message("changePassword")}</h4>
      <p className="mt-2 text-sm text-gray-400">{message("passwordGuidance")}</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {[["currentPassword", "current-password"], ["newPassword", "new-password"], ["confirmPassword", "new-password"]].map(([key, autocomplete]) => <label key={key} className="text-sm text-gray-300">{message(key)}
          <span className="flex gap-2"><input className={field} type={visible[key] ? "text" : "password"} autoComplete={autocomplete} maxLength={1024} value={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} aria-label={message(key)} /><button type="button" className="mt-1.5 shrink-0 text-xs text-pink-200 underline" aria-label={`${visible[key] ? message("hidePassword") : message("showPassword")}: ${message(key)}`} onClick={() => setVisible((current) => ({ ...current, [key]: !current[key] }))}>{visible[key] ? message("hidePassword") : message("showPassword")}</button></span>
        </label>)}
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-red-300">{error}</p>}
      {success && <p role="status" className="mt-4 text-sm text-emerald-300">{success}</p>}
      <button type="submit" disabled={saving} className="mt-5 rounded-lg bg-pink-600 px-4 py-2.5 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-pink-300 disabled:opacity-50">{saving ? message("saving") : message("changePassword")}</button>
    </form>
  </div>;
}
