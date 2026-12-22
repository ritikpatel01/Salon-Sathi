import CustomSelect from "../ui/CustomSelect.jsx";
import CustomDatePicker from "../ui/CustomDatePicker.jsx";
import { useState } from "react";

const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-white/15 bg-[#150b1e] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400";
const button = "rounded-lg border border-white/15 px-4 py-2.5 text-sm font-medium text-gray-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-pink-400";

const defaultFilters = { basis: "scheduled", source: "", status: "", serviceId: "", staffId: "" };

export default function ReportFilters({ range, options, statuses, onApply }) {
  const [draft, setDraft] = useState(defaultFilters);
  const [validation, setValidation] = useState("");
  const from = draft.from ?? range?.from ?? "";
  const to = draft.to ?? range?.to ?? "";

  function change(event) {
    const { name, value } = event.target;
    setDraft((current) => ({ ...current, [name]: value }));
    setValidation("");
  }

  function apply(event) {
    event.preventDefault();
    if (Boolean(from) !== Boolean(to) || (from && to && from > to)) {
      setValidation("Enter a start and end date in order, or leave both blank.");
      return;
    }
    if (from && to && Date.parse(to) - Date.parse(from) > 89 * 86_400_000) {
      setValidation("Choose a range of no more than 90 calendar days.");
      return;
    }
    setValidation("");
    onApply(Object.fromEntries(Object.entries({ ...draft, from, to }).filter(([, value]) => Boolean(value))));
  }

  function reset() {
    setDraft(defaultFilters);
    setValidation("");
    onApply({ basis: defaultFilters.basis });
  }

  return (
    <form className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5" onSubmit={apply} aria-label="Appointment report filters">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="min-w-0 text-sm text-gray-300">Date basis
          <CustomSelect className={field} name="basis" value={draft.basis} onChange={change}>
            <option value="scheduled">Scheduled date</option>
            <option value="created">Booking created date</option>
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">From
          <CustomDatePicker className={field} name="from" value={from} onChange={change} />
        </label>
        <label className="min-w-0 text-sm text-gray-300">To
          <CustomDatePicker className={field} name="to" value={to} onChange={change} />
        </label>
        <label className="min-w-0 text-sm text-gray-300">Booking channel
          <CustomSelect className={field} name="source" value={draft.source} onChange={change}>
            <option value="">All channels</option>
            <option value="public">Public booking</option>
            <option value="otherOrUnknown">Other or unknown</option>
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">Staff
          <CustomSelect className={field} name="staffId" value={draft.staffId} onChange={change} disabled={!options.data}>
            <option value="">All staff</option>
            {options.data?.staff.map(({ _id, name, status }) =>
              <option key={_id} value={_id}>{name}{status === "inactive" ? " (inactive)" : ""}</option>)}
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">Service
          <CustomSelect className={field} name="serviceId" value={draft.serviceId} onChange={change} disabled={!options.data}>
            <option value="">All services</option>
            {options.data?.services.map(({ _id, name, isArchived }) =>
              <option key={_id} value={_id}>{name}{isArchived ? " (archived)" : ""}</option>)}
          </CustomSelect>
        </label>
        <label className="min-w-0 text-sm text-gray-300">Appointment status
          <CustomSelect className={field} name="status" value={draft.status} onChange={change}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([status, name]) => <option key={status} value={status}>{name}</option>)}
          </CustomSelect>
        </label>
      </div>
      {validation && <p role="alert" className="text-sm text-rose-200">{validation}</p>}
      {options.status === "error" && (
        <p className="text-sm text-amber-200">
          Staff and service filters could not be loaded.{" "}
          <button type="button" className="underline" onClick={options.refresh}>Retry filters</button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="rounded-lg bg-pink-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-pink-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pink-400">Apply filters</button>
        <button type="button" className={button} onClick={reset}>Reset</button>
      </div>
    </form>
  );
}
