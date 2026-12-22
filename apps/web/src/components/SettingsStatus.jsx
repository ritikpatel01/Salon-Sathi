import { workflowErrorText } from "./workflowResource.js";

export function SettingsFeedback({ error = "", message = "", saving = false, reloading = false }) {
  return (
    <>
      {error && <p role="alert" className="rounded-lg bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p>}
      {message && <p role="status" className="rounded-lg bg-emerald-400/10 p-3 text-sm text-emerald-200">{message}</p>}
      {saving && <p role="status" className="text-sm text-gray-300">Saving changes…</p>}
      {reloading && <p role="status" className="text-sm text-gray-300">Reloading saved settings…</p>}
    </>
  );
}

export function SettingsLoadState({ status, error, retry, loadingText = "Loading salon settings…" }) {
  const panel = "rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-6";
  const button = "rounded-lg border border-white/15 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400";
  if (status === "loading") return <p role="status" className={`${panel} text-sm text-gray-300`}>{loadingText}</p>;
  const missing = status === "success" || error?.response?.status === 404;
  return (
    <div className={`${panel} flex flex-wrap items-center justify-between gap-3`}>
      <p role={missing ? "status" : "alert"} className="text-sm text-gray-300">
        {missing ? "No salon profile is available for this account." : workflowErrorText(error)}
      </p>
      <button type="button" className={button} onClick={retry}>Retry</button>
    </div>
  );
}
