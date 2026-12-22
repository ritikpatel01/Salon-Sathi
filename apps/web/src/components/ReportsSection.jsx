import CustomSelect from "./ui/CustomSelect.jsx";
import CustomDatePicker from "./ui/CustomDatePicker.jsx";
import { useCallback, useState } from "react";
import api from "../api/axios";
import { useInventoryResource, workflowErrorText } from "./workflowResource.js";
import AppointmentReport from "./reports/AppointmentReport.jsx";
import CustomerReport from "./reports/CustomerReport.jsx";
import InventoryReport from "./reports/InventoryReport.jsx";
import ReportFilters from "./reports/ReportFilters.jsx";
import ServiceReport from "./reports/ServiceReport.jsx";
import StaffReport from "./reports/StaffReport.jsx";
import { useAuth } from "../context/useAuth.js";
import { dashboardMessage as t } from "../i18n/dashboardMessages.js";

const initialQuery = { basis: "scheduled", page: 1, limit: 25, sort: "date", direction: "desc" };
const appointmentStatuses = {
  pending: "Pending", confirmed: "Confirmed", completed: "Completed",
  cancelled: "Cancelled", noShow: "No-show", expired: "Expired hold",
};

function AppointmentReports() {
  const [query, setQuery] = useState(initialQuery);
  const loadReport = useCallback((signal) => api.get("/reports/appointments", { params: query, signal }), [query]);
  const loadOptions = useCallback(async (signal) => {
    const [staff, services] = await Promise.all([api.get("/staff", { signal }), api.get("/services", { signal })]);
    return { data: { staff: staff.data.staff, services: services.data.services } };
  }, []);

  const report = useInventoryResource(loadReport);
  const options = useInventoryResource(loadOptions);
  const range = query.from ? query : report.data?.range;
  const applyFilters = (filters) => setQuery({ ...initialQuery, ...filters });
  const updateTable = (changes) => setQuery((current) => ({
    ...current, from: range?.from, to: range?.to, ...changes,
  }));

  return (
    <section className="space-y-5" aria-labelledby="appointment-reports-title">
      <div>
        <h2 id="appointment-reports-title" className="text-xl font-semibold text-white">Appointment reports</h2>
        <p className="mt-1 text-sm text-gray-400">All dates and times use Asia/Kathmandu.</p>
      </div>
      <ReportFilters range={range} options={options} statuses={appointmentStatuses} onApply={applyFilters} />
      {report.status === "loading" && (
        <p role="status" className="rounded-2xl border border-white/10 bg-[#13091d] p-5 text-sm text-gray-300">Loading appointment report…</p>
      )}
      {report.status === "error" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 p-5 text-sm text-rose-100">
          <p role="alert">{workflowErrorText(report.error)}</p>
          <button type="button" className="rounded-lg border border-white/15 px-4 py-2 focus-visible:outline-2 focus-visible:outline-pink-400" onClick={report.refresh}>Retry report</button>
        </div>
      )}
      {report.status === "success" && (
        <AppointmentReport report={report.data} query={query} statuses={appointmentStatuses} onPage={(page) => updateTable({ page })}
          onSort={(sort, direction) => updateTable({ sort, direction, page: 1 })} />
      )}
    </section>
  );
}

const reports = {
  appointments: { label: "Appointments" },
  customers: { label: "Customers", title: "Customer visits", View: CustomerReport },
  staff: { label: "Staff", title: "Staff performance", View: StaffReport, id: "staffId" },
  services: { label: "Services", title: "Service performance", View: ServiceReport, id: "serviceId" },
  inventory: { label: "Inventory" },
};

const field = "mt-1.5 block w-full min-w-0 rounded-lg border border-white/15 bg-[#150b1e] px-3 py-2.5 text-sm text-white focus-visible:outline-2 focus-visible:outline-pink-400";
const action = "rounded-lg border border-white/15 px-4 py-2 text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-pink-400";
const performanceDefaults = { page: 1, limit: 25, sort: "scheduled", direction: "desc" };

function ScheduledReportFilters({ kind, range, options, onApply }) {
  const [draft, setDraft] = useState({});
  const [error, setError] = useState("");
  const from = draft.from ?? range?.from ?? "";
  const to = draft.to ?? range?.to ?? "";
  const { id, label } = reports[kind];
  const catalogue = options.data?.[kind] ?? [];
  const categories = kind === "services"
    ? [...new Set(catalogue.map(({ category }) => category).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : [];

  function change({ target: { name, value } }) {
    setDraft((current) => ({ ...current, [name]: value }));
    setError("");
  }

  function apply(event) {
    event.preventDefault();
    if (Boolean(from) !== Boolean(to) || (from && from > to)) {
      setError("Enter a start and end date in order, or leave both blank.");
      return;
    }
    if (from && Date.parse(to) - Date.parse(from) > 89 * 86_400_000) {
      setError("Choose a range of no more than 90 calendar days.");
      return;
    }
    setError("");
    onApply(Object.fromEntries(Object.entries({ ...draft, from, to }).filter(([, value]) => value)));
  }

  function reset() {
    setDraft({});
    setError("");
    onApply({});
  }

  return (
    <form onSubmit={apply} aria-label={`${label} report filters`} className="space-y-4 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="min-w-0 text-sm text-gray-300">From
          <CustomDatePicker name="from" value={from} onChange={change} className={field} />
        </label>
        <label className="min-w-0 text-sm text-gray-300">To
          <CustomDatePicker name="to" value={to} onChange={change} className={field} />
        </label>
        {id && (
          <label className="min-w-0 text-sm text-gray-300">{kind === "staff" ? "Staff member" : "Service"}
            <CustomSelect name={id} className={field} value={draft[id] ?? ""} disabled={!options.data} onChange={change}>
              <option value="">All {label.toLowerCase()}</option>
              {catalogue.map(({ _id, name, status, isArchived }) => (
                <option key={_id} value={_id}>{name}{isArchived ? " (archived)" : status === "inactive" ? " (inactive)" : ""}</option>
              ))}
            </CustomSelect>
          </label>
        )}
        {kind === "services" && (
          <label className="min-w-0 text-sm text-gray-300">Current category
            <CustomSelect name="category" className={field} value={draft.category ?? ""} disabled={!options.data} onChange={change}>
              <option value="">All categories</option>
              {categories.map((category) => <option value={category} key={category}>{category}</option>)}
            </CustomSelect>
          </label>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-rose-200">{error}</p>}
      {options.status === "error" && (
        <p className="text-sm text-amber-200">Filters could not be loaded. <button type="button" className="underline" onClick={options.refresh}>Retry filters</button></p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="rounded-lg bg-pink-600 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-500 focus-visible:outline-2 focus-visible:outline-pink-400">Apply filters</button>
        <button type="button" className={action} onClick={reset}>Reset</button>
      </div>
    </form>
  );
}

function ScheduledReports({ kind }) {
  const { id, title, View } = reports[kind];
  const defaults = id ? performanceDefaults : null;
  const [query, setQuery] = useState(() => ({ ...defaults }));
  const loadReport = useCallback((signal) => api.get(`/reports/${kind}`, { params: query, signal }), [kind, query]);
  const loadOptions = useCallback((signal) => id ? api.get(`/${kind}`, { signal }) : { data: null }, [id, kind]);
  const report = useInventoryResource(loadReport);
  const options = useInventoryResource(loadOptions);
  const range = query.from ? query : report.data?.range;
  const updateTable = (changes) => setQuery((current) => ({ ...current, from: range?.from, to: range?.to, ...changes }));

  return (
    <section aria-labelledby="scheduled-report-title" className="space-y-5">
      <div>
        <h2 id="scheduled-report-title" className="text-xl font-semibold text-white">{title}</h2>
        <p className="mt-1 text-sm text-gray-400">Grouped by scheduled date in Asia/Kathmandu.</p>
      </div>
      <ScheduledReportFilters kind={kind} range={range} options={options} onApply={(filters) => setQuery({ ...defaults, ...filters })} />
      {report.status === "loading" && <p role="status" className="rounded-2xl border border-white/10 bg-[#13091d] p-5 text-sm text-gray-300">Loading report…</p>}
      {report.status === "error" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-400/25 bg-rose-500/10 p-5 text-sm text-rose-100">
          <p role="alert">{workflowErrorText(report.error)}</p>
          <button type="button" className={action} onClick={report.refresh}>Retry report</button>
        </div>
      )}
      {report.status === "success" && (
        <View report={report.data} query={query} onPage={(page) => updateTable({ page })}
          onSort={(sort, direction) => updateTable({ sort, direction, page: 1 })} />
      )}
    </section>
  );
}

export default function ReportsSection() {
  const { user } = useAuth();
  const language = ["en", "ne", "hi"].includes(user?.preferredLanguage) ? user.preferredLanguage : "en";
  const message = (key) => t(language, key);
  const [kind, setKind] = useState("appointments");
  const labels = { appointments: "appointmentsReport", customers: "Customers", staff: "Staff", services: "Services", inventory: "inventoryReport" };
  return (
    <div className="space-y-5">
      <nav aria-label={message("reportsNav")} className="flex flex-wrap gap-2 border-b border-white/10 pb-4">
        {Object.entries(reports).map(([key, { label }]) => (
          <button type="button" key={key} aria-pressed={kind === key} onClick={() => setKind(key)}
            className={`${action} ${kind === key ? "bg-pink-500/20 text-pink-100" : "text-gray-300"}`}>
            {message(labels[key] || label)}
          </button>
        ))}
      </nav>
      {kind === "appointments" ? <AppointmentReports /> : kind === "inventory" ? <InventoryReport /> : <ScheduledReports key={kind} kind={kind} />}
    </div>
  );
}
