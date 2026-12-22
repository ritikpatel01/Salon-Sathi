import DailyEarnings from "./DailyEarnings.jsx";
import { useCallback, useEffect, useState } from "react";
import api from "../../api/axios";
import { useInventoryResource } from "../workflowResource.js";
import { AppointmentStatus, AppointmentTrend } from "./AppointmentReport.jsx";
import { InventorySnapshot } from "./InventoryReport.jsx";
import ReportRangeForm, { ReportFeedback } from "./ReportRangeForm.jsx";
import { MetricCards } from "./StaffReport.jsx";
import { dashboardMessage as t } from "../../i18n/dashboardMessages.js";

const metricIcons = [
  "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-13 5 3 3 5-5",
  "M3 6h18v13H3zM3 10h18M7 15h4",
  "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2m10-14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3.5 3.5 0 0 1 0 7m2 4q4 1 4 6",
  "M16 21v-2a5 5 0 0 0-5-5H8a5 5 0 0 0-5 5v2m10-14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM20 7v5m0 4v.1",
];

const statuses = {
  pending: "Pending", confirmed: "Confirmed", completed: "Completed",
  cancelled: "Cancelled", noShow: "No-show", expired: "Expired hold",
};

export function OverviewContent({ report, language = "en", onInventory }) {
  const message = (key) => t(language, key);
  const { salonName, appointments, customers, inventory } = report.data;
  return (
    <div className="space-y-5">
      <p className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-2xl border border-violet-300/10 bg-violet-400/[0.06] px-3.5 py-2 text-xs font-medium text-slate-300 [overflow-wrap:anywhere]">{salonName && <span className="text-pink-300">{salonName} · </span>}{report.range.from} to {report.range.to} · Asia/Kathmandu</p>
      <MetricCards icons={metricIcons} items={[
        [message("scheduledAppointments"), appointments.count],
        [message("completedValue"), appointments.completedAppointmentValueNpr, true],
        [message("identifiedVisitors"), customers.identifiedVisitors],
        ["Unreconciled guest appointments", customers.unreconciledGuestCompletedAppointments],
      ]} />
      <p className="border-l-2 border-violet-400/40 pl-3 text-xs leading-5 text-slate-400">Appointment value uses the booked prices of completed services. Visitor figures use completed appointments.</p>
      {appointments.count === 0 ? <p className="rounded-2xl border border-white/10 bg-[#13091d] p-5 text-sm text-gray-400">{message("noAppointments")}</p> : (
        <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.85fr)_minmax(320px,1fr)]">
          <AppointmentTrend days={appointments.daily} basis="scheduled" />
          <AppointmentStatus statusCounts={appointments.statusCounts} statuses={statuses} />
        </div>
      )}
      <DailyEarnings from={report.range.from} to={report.range.to} />
      <InventorySnapshot onInventory={onInventory} snapshot={inventory} />
    </div>
  );
}

export default function OverviewReport({ language = "en", onInventory, refreshSignal = 0 }) {
  const [query, setQuery] = useState({});
  const load = useCallback((signal) => api.get("/reports/overview", { params: query, signal }), [query]);
  const report = useInventoryResource(load);
  const refreshReport = report.refresh;
  useEffect(() => {
    if (refreshSignal <= 0) return undefined;
    const refreshTimer = setTimeout(refreshReport, 0);
    return () => clearTimeout(refreshTimer);
  }, [refreshSignal, refreshReport]);
  return (
    <section aria-label="Salon overview" className="space-y-5">
      <ReportRangeForm quickRanges label="Overview dates" range={query.from ? query : report.data?.range} onApply={setQuery} onReset={() => setQuery({})} />
      <ReportFeedback report={report} />
      {report.status === "success" && <OverviewContent onInventory={onInventory} report={report.data} language={language} />}
    </section>
  );
}
