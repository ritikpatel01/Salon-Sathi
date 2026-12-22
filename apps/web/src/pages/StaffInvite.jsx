import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import api, { fetchCsrfToken } from "../api/axios";
import { exceedsPasswordByteLimit } from "../context/passwordPolicy.js";

function StaffInvite() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (exceedsPasswordByteLimit(password)) {
      setError("Password cannot exceed 72 bytes.");
      return;
    }
    setSaving(true);
    try {
      await fetchCsrfToken();
      await api.post("/staff/invitations/accept", { token, password });
      navigate("/login?staffInvite=accepted", { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to accept invitation. Please request a new invitation from your salon.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="relative isolate flex min-h-screen items-center justify-center overflow-hidden bg-[#08050c] px-4 py-10 text-white">
      <div className="pointer-events-none absolute -left-40 top-1/4 h-96 w-96 rounded-full bg-purple-700/20 blur-[130px]" />
      <div className="pointer-events-none absolute -right-40 bottom-0 h-96 w-96 rounded-full bg-pink-600/15 blur-[130px]" />
      <section className="relative z-10 w-full max-w-lg rounded-3xl border border-pink-500/30 bg-gradient-to-br from-[#190d20]/95 to-[#0d0812]/95 p-6 shadow-2xl shadow-purple-950/40 sm:p-9">
        <span className="inline-flex rounded-full border border-pink-500/30 bg-pink-500/10 px-4 py-2 text-xs font-semibold tracking-[0.16em] text-pink-300">SALONSATHI STAFF INVITATION</span>
        <h1 className="mt-5 text-3xl font-bold">Set your password</h1>
        <p className="mt-3 text-sm leading-6 text-gray-400">Create a password to securely access your staff workspace.</p>
        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <label className="block text-sm font-medium text-gray-200">Password
            <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-white outline-none focus:border-pink-400" />
          </label>
          <label className="block text-sm font-medium text-gray-200">Confirm password
            <input type="password" required minLength={8} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-white outline-none focus:border-pink-400" />
          </label>
          {error && <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300">{error}</p>}
          <button type="submit" disabled={saving} className="w-full rounded-full bg-gradient-to-r from-pink-600 to-fuchsia-500 py-3.5 font-semibold shadow-lg shadow-pink-600/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60">
            {saving ? "Accepting invitation..." : "Accept invitation"}
          </button>
        </form>
        <p className="mt-6 text-center text-sm text-gray-400">Already have an account? <Link to="/login" className="text-pink-300 hover:text-pink-200">Sign in</Link></p>
      </section>
    </main>
  );
}

export default StaffInvite;
