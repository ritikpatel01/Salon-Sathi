import { useState } from "react";
import { workflowErrorText } from "../workflowResource.js";
import CustomDatePicker from "../ui/CustomDatePicker.jsx";

const field = "mt-1 block min-h-11 w-full min-w-0 rounded-lg border border-white/15 bg-[#150b1e] px-3 py-2 text-base text-white [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-pink-400";
const button = "min-h-11 rounded-lg border border-white/15 px-4 py-2 text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-pink-400";

const kathmandu = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu", year: "numeric", month: "2-digit", day: "2-digit",
});

function overviewPresets(now = new Date()) {
  const today = kathmandu.format(now);
  // Offset the calendar date, independent of the browser's local timezone.
  const offset = days => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
  return [
    { label: "Last 7 days", from: offset(-6), to: today },
    { label: "Last 30 days", from: offset(-29), to: today },
    { label: "This month", from: today.slice(0, 8) + "01", to: today },
    { label: "Include upcoming", from: offset(-29), to: offset(7), hint: "Last 30 days plus the next 7 days" },
  ];
}

export default function ReportRangeForm({ label, range, onApply, onReset, children, quickRanges = false }) {
  const [draft, setDraft] = useState({});
  const [error, setError] = useState("");
  const from = draft.from ?? range?.from ?? "";
  const to = draft.to ?? range?.to ?? "";

  function change(event) {
    const { name, value } = event.target;
    setDraft((current) => ({ ...current, [name]: value }));
    setError("");
  }

  function submit(event) {
    event.preventDefault();
    if (Boolean(from) !== Boolean(to) || (from && from > to)) {
      setError("Enter both dates in order, or leave them blank for the default range.");
      return;
    }
    if (from && Date.parse(to) - Date.parse(from) > 89 * 86_400_000) {
      setError("Choose a range of no more than 90 calendar days.");
      return;
    }
    setError("");
    onApply(from ? { from, to } : {});
  }

  function reset() {
    setDraft({});
    setError("");
    onReset();
  }

  return (
    <form aria-label={label} onSubmit={submit} className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5">
      <div className={quickRanges ? "grid items-end gap-3 sm:grid-cols-2 md:grid-cols-[1fr_1fr_auto]" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-4"}>
        <label className="min-w-0 text-sm text-gray-300">From
          <CustomDatePicker className={field} name="from" value={from} onChange={change} />
        </label>
        <label className="min-w-0 text-sm text-gray-300">To
          <CustomDatePicker className={field} name="to" value={to} onChange={change} />
        </label>
        {children}
        <div className={quickRanges ? "flex flex-wrap gap-2 sm:col-span-2 md:col-span-1" : "col-span-full mt-1 flex flex-wrap gap-2"}>
          <button type="submit" className="min-h-11 rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-500 focus-visible:outline-2 focus-visible:outline-pink-400">Apply filters</button>
          <button type="button" className={button} onClick={reset}>Reset</button>
        </div>
      </div>
      {quickRanges && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick date ranges">
          {overviewPresets().map(preset => (
            <button key={preset.label} type="button" title={preset.hint}
              aria-pressed={from === preset.from && to === preset.to}
              onClick={() => {
                const dates = { from: preset.from, to: preset.to };
                setError("");
                setDraft(dates);
                onApply(dates);
              }}
              className="min-h-11 rounded-full border border-white/10 bg-white/[0.025] px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-fuchsia-300/35 hover:text-white focus-visible:outline-2 focus-visible:outline-pink-300 aria-pressed:border-pink-300/25 aria-pressed:bg-pink-400/10 aria-pressed:text-pink-200">
              {preset.label}
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
    </form>
  );
}

export function ReportFeedback({ report }) {
  if (report.status === "loading") {
    return <p role="status" className="rounded-2xl border border-white/10 bg-[#13091d] p-5 text-sm text-gray-300">Loading report…</p>;
  }
  if (report.status === "error") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 p-5 text-sm text-rose-100">
        <p role="alert">{workflowErrorText(report.error)}</p>
        <button type="button" className={button} onClick={report.refresh}>Retry report</button>
      </div>
    );
  }
  return null;
}
