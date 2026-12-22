import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import api, { fetchCsrfToken } from "../api/axios";
import { exceedsPasswordByteLimit } from "../context/passwordPolicy.js";
import { useAuth } from "../context/useAuth.js";
import BrandLogo from "../components/BrandLogo.jsx";

const recoveryPath = "/forgot-password";
const inputClass = "mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-base text-white outline-none focus:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/40";
const linkClass = "font-semibold text-pink-300 hover:text-pink-200";
const buttonClass = "w-full rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 py-3.5 font-semibold shadow-lg shadow-pink-600/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60";
const defaultError = "Unable to connect to the server. Please try again.";
const emptyCode = () => Array(6).fill("");

function VerifyOtpForm({ email, resendAt, loading, error, message, onVerify, onResend }) {
  const [digits, setDigits] = useState(emptyCode);
  const [countdown, setCountdown] = useState(null);
  const inputs = useRef([]);

  useEffect(() => { inputs.current[0]?.focus(); }, []);
  useEffect(() => {
    const tick = () => setCountdown({ resendAt, seconds: Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)) });
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [resendAt]);

  function enterDigits(index, value) {
    const entered = value.replace(/[^0-9]/g, "").slice(0, 6);
    if (!entered) {
      if (!value) setDigits((current) => current.map((digit, slot) => slot === index ? "" : digit));
      return;
    }
    const start = entered.length === 6 ? 0 : index;
    setDigits((current) => current.map((digit, slot) => entered[slot - start] ?? digit));
    inputs.current[Math.min(start + entered.length, 5)]?.focus();
  }

  function handleBackspace(event, index) {
    if (event.key !== "Backspace") return;
    event.preventDefault();
    const target = index > 0 && !digits[index] ? index - 1 : index;
    setDigits((current) => current.map((digit, slot) => slot === target ? "" : digit));
    inputs.current[target]?.focus();
  }

  async function resend() {
    if (await onResend()) {
      setDigits(emptyCode());
      inputs.current[0]?.focus();
    }
  }

  const cooldown = countdown?.resendAt === resendAt ? countdown.seconds : 60;
  return (
    <>
      <p className="mt-3 text-sm leading-6 text-gray-400">Enter the six-digit code for <strong className="break-all text-gray-200">{email}</strong>. Codes expire after 10 minutes.</p>
      {message && <p role="status" className="mt-4 text-sm leading-6 text-gray-400">{message}</p>}
      <form className="mt-6 space-y-5" onSubmit={(event) => { event.preventDefault(); void onVerify(digits.join("")); }}>
        <div role="group" aria-label="Six-digit verification code" className="grid grid-cols-6 gap-2">
          {digits.map((digit, index) => (
            <input key={index} ref={(input) => { inputs.current[index] = input; }}
              aria-label={`Digit ${index + 1}`} type="text" inputMode="numeric"
              autoComplete={index === 0 ? "one-time-code" : "off"} value={digit}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => enterDigits(index, event.currentTarget.value)}
              onKeyDown={(event) => handleBackspace(event, index)}
              onPaste={(event) => { event.preventDefault(); enterDigits(index, event.clipboardData.getData("text")); }}
              className="h-12 w-full rounded-xl border border-white/10 bg-black/30 text-center text-lg text-white outline-none focus:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/40"
            />
          ))}
        </div>
        {error && <RecoveryError>{error}</RecoveryError>}
        <button type="submit" className={buttonClass} disabled={Boolean(loading) || digits.join("").length !== 6}>
          {loading === "verify" ? "Verifying…" : "Verify code"}
        </button>
      </form>
      <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <button type="button" onClick={() => void resend()} disabled={Boolean(loading) || cooldown > 0} className={`${linkClass} disabled:cursor-not-allowed disabled:text-gray-400`}>
          {loading === "resend" ? "Requesting code…" : cooldown ? `Resend code in ${cooldown}s` : "Resend code"}
        </button>
        <Link to={recoveryPath} className={linkClass}>Use a different email</Link>
      </div>
    </>
  );
}

function RecoveryError({ children }) {
  return <p role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm leading-6 text-red-200">{children}</p>;
}

export default function PasswordRecovery() {
  const step = useParams()["*"];
  const navigate = useNavigate();
  const { refreshUser } = useAuth();
  const [email, setEmail] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [authorization, setAuthorization] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState("");
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState(null);

  const error = failure?.step === step ? failure.message : "";
  const title = step === "verify" ? "Verify your code" : step === "new-password" ? "Choose a new password" : step === "success" ? "Password reset complete" : "Forgot password?";

  async function request(action, endpoint, body) {
    if (loading) return null;
    setLoading(action);
    setFailure(null);
    try {
      await fetchCsrfToken();
      const { data } = await api.post(endpoint, body);
      return data;
    } catch (requestError) {
      const data = requestError.response?.data;
      setFailure({ step, message: data?.errors?.[0]?.message || data?.message || defaultError });
      return null;
    } finally {
      setLoading("");
    }
  }

  async function sendCode(address, resend = false) {
    const data = await request(resend ? "resend" : "send", "/auth/forgot-password", { email: address });
    if (!data) return false;
    setEmail(address);
    setMessage(data.message);
    setResendAt(Date.now() + data.resendAfterSeconds * 1000);
    setAuthorization("");
    setSuccess(false);
    if (!resend) navigate(`${recoveryPath}/verify`, { replace: true });
    return true;
  }

  async function verify(otp) {
    if (otp.length !== 6) return;
    const data = await request("verify", "/auth/verify-password-otp", { email, otp });
    if (!data) return;
    setAuthorization(data.resetAuthorization);
    navigate(`${recoveryPath}/new-password`, { replace: true });
  }

  async function changePassword(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = fields.get("password");
    const message = password !== fields.get("confirmation")
      ? "Passwords do not match."
      : exceedsPasswordByteLimit(password) ? "Password cannot exceed 72 bytes." : "";
    if (message) {
      setFailure({ step, message });
      return;
    }
    const data = await request("reset", "/auth/reset-password", { email, resetAuthorization: authorization, password });
    if (!data) return;
    setAuthorization("");
    setSuccess(true);
    void refreshUser().catch(() => {});
  }

  if (step === "new-password" && success) {
    return <Navigate to={`${recoveryPath}/success`} replace />;
  }
  if ((step === "verify" && !email) || (step === "new-password" && !authorization)
    || (step === "success" && !success) || (step && !["verify", "new-password", "success"].includes(step))) {
    return <Navigate to={recoveryPath} replace />;
  }

  return (
    <main className="relative isolate flex min-h-screen items-center justify-center overflow-hidden bg-[#08050c] px-4 py-10 text-white sm:py-14">
      <div className="pointer-events-none absolute -left-40 top-1/4 h-96 w-96 rounded-full bg-purple-700/20 blur-[130px]" />
      <div className="pointer-events-none absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-pink-600/15 blur-[130px]" />
      <div className="relative z-10 w-full max-w-md">
        <Link to="/" className="mb-8 flex justify-center rounded-lg" aria-label="SalonSathi home">
          <BrandLogo className="h-14 w-auto max-w-[220px] object-contain" />
        </Link>
        <section className="rounded-3xl border border-pink-500/30 bg-gradient-to-br from-[#190d20]/95 to-[#0d0812]/95 p-6 shadow-2xl shadow-purple-950/40 sm:p-9">
          <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
          {!step && (
            <>
              <p className="mt-3 text-sm leading-6 text-gray-400">Enter the email address you use to sign in. If the account is eligible, you can recover it with a six-digit code.</p>
              <form className="mt-6 space-y-5" onSubmit={(event) => {
                event.preventDefault();
                void sendCode(new FormData(event.currentTarget).get("email").trim());
              }}>
                <label className="block text-sm font-medium text-gray-200">Email address
                  <input className={inputClass} name="email" type="email" defaultValue={email}
                    autoComplete="email" autoCapitalize="none" spellCheck={false} required />
                </label>
                {error && <RecoveryError>{error}</RecoveryError>}
                <button type="submit" disabled={Boolean(loading)} className={buttonClass}>
                  {loading ? "Requesting code…" : "Send verification code"}
                </button>
              </form>
            </>
          )}
          {step === "verify" && <VerifyOtpForm email={email} resendAt={resendAt} loading={loading}
            error={error} message={message} onVerify={verify} onResend={() => sendCode(email, true)} />}
          {step === "new-password" && (
            <>
              <p className="mt-3 text-sm leading-6 text-gray-400">Choose a new password with at least 8 characters.</p>
              <form className="mt-6 space-y-5" onSubmit={changePassword}>
                <label className="block text-sm font-medium text-gray-200">New password
                  <input className={inputClass} name="password" type="password" autoComplete="new-password" minLength={8} required />
                </label>
                <label className="block text-sm font-medium text-gray-200">Confirm new password
                  <input className={inputClass} name="confirmation" type="password" autoComplete="new-password" minLength={8} required />
                </label>
                {error && <RecoveryError>{error}</RecoveryError>}
                <button type="submit" disabled={Boolean(loading)} className={buttonClass}>
                  {loading ? "Saving password…" : "Reset password"}
                </button>
              </form>
              <Link to={recoveryPath} className={`mt-5 block text-sm ${linkClass}`}>Request a new code</Link>
            </>
          )}
          {step === "success" && <p role="status" className="mt-5 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm leading-6 text-emerald-100">Your password has been reset. You can now sign in with your new password.</p>}
          <Link to="/login" className={`mt-5 block text-sm ${linkClass}`}>Back to sign in</Link>
        </section>
      </div>
    </main>
  );
}
