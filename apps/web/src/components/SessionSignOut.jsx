import { useState } from "react";
import { useAuth } from "../context/useAuth.js";

export default function SessionSignOut() {
  const { logout } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function signOut() {
    setPending(true);
    setError("");
    try {
      await logout();
    } catch (requestError) {
      setError(requestError.response?.data?.message || "Unable to sign out. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <button type="button" disabled={pending} onClick={signOut} className="rounded-xl border border-pink-400/30 bg-[#130b1a] px-4 py-2.5 text-sm text-pink-200 transition hover:border-pink-400/50 hover:bg-fuchsia-400/[0.06] disabled:opacity-50">
        {pending ? "Signing out..." : "Sign out"}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
    </div>
  );
}
