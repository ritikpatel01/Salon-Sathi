import { MetricCards } from "./StaffReport.jsx";

const panel = "min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5";

export default function CustomerReport({ report }) {
  const { totals } = report.data;
  const { frequency } = totals;
  const cards = [
    ["Identified visitors", totals.identifiedVisitors],
    ["First-time visitors", totals.firstTimeVisitors],
    ["Returning visitors", totals.returningVisitors],
    ["Identified completed appointments", totals.identifiedCompletedAppointments],
    ["Unreconciled guest appointments", totals.unreconciledGuestCompletedAppointments],
    ["Other unidentified appointments", totals.otherUnidentifiedCompletedAppointments],
    ["Average visits per identified visitor", totals.averageVisitsPerIdentifiedVisitor],
  ];

  return (
    <div className="space-y-5">
      <MetricCards items={cards} />
      <p className="text-sm text-gray-400">Visits count completed appointments. First-time visitors had their first recorded completed visit at this salon in the selected range.</p>
      {totals.identifiedCompletedAppointments + totals.unreconciledGuestCompletedAppointments + totals.otherUnidentifiedCompletedAppointments === 0 && (
        <p className={`${panel} text-sm text-gray-400`}>No completed appointments in this range.</p>
      )}
      <section aria-labelledby="visit-frequency-title" className={panel}>
        <h3 id="visit-frequency-title" className="mb-3 font-semibold text-white">Completed visits per identified visitor</h3>
        <MetricCards items={[["1 visit", frequency.oneVisit], ["2–3 visits", frequency.twoToThreeVisits], ["4 or more visits", frequency.fourOrMoreVisits]]} />
      </section>
    </div>
  );
}
