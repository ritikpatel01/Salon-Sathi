const panel = "min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5";
const button = "rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-40";
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Kathmandu" });
const shortDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kathmandu" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kathmandu" });
const countFormat = new Intl.NumberFormat("en-NP");
const moneyFormat = new Intl.NumberFormat("en-NP", { style: "currency", currency: "NPR", currencyDisplay: "code", minimumFractionDigits: 0 });
const rateFormat = new Intl.NumberFormat("en-NP", { style: "percent", maximumFractionDigits: 1 });
const money = (amount) => typeof amount === "number" ? moneyFormat.format(amount) : "—";
const rate = (value) => value === null ? "—" : rateFormat.format(value);

const statusDots = {
  pending: "bg-amber-400", confirmed: "bg-emerald-400", completed: "bg-violet-400",
  cancelled: "bg-rose-400", noShow: "bg-orange-400", expired: "bg-slate-400",
};

export function AppointmentTrend({ days, basis }) {
  const maximum = Math.max(1, ...days.map(({ count }) => count));
  // Keep both endpoints visible even for the full 90-day report.
  const last = days.length - 1;
  const ticks = new Set([0, Math.round(last / 3), Math.round(2 * last / 3), last]);
  return (
    <section className={panel} aria-labelledby="appointment-trend-title">
      <h3 id="appointment-trend-title" className="font-semibold">Appointment trend</h3>
      <p className="mt-1 text-sm text-gray-400">{basis === "created" ? "Bookings created per day" : "Appointments scheduled per day"}</p>
      <ul className="relative mt-9 flex h-40 items-stretch border-b border-white/10 bg-[linear-gradient(to_bottom,rgba(255,255,255,0.055)_1px,transparent_1px)] bg-size-[100%_25%]"
        aria-label="Daily appointment counts">
        {days.map(({ date, count }, index) => {
          const label = `${dateFormat.format(new Date(date))} · ${countFormat.format(count)} ${count === 1 ? "appointment" : "appointments"}`;
          const position = (index + 0.5) / days.length;
          const align = position < 0.33 ? "left-0" : position > 0.67 ? "right-0" : "left-1/2 -translate-x-1/2";
          return (
            <li key={date} aria-label={label} tabIndex={count ? 0 : undefined}
              className="group flex min-w-0 flex-1 items-end justify-center rounded-sm hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-pink-300">
              <div aria-hidden="true" className="relative w-3/4 max-w-10 rounded-t-md bg-linear-to-t from-purple-600 via-fuchsia-500 to-pink-400 transition group-hover:brightness-125"
                style={{ height: `${(count / maximum) * 100}%`, minHeight: count ? 3 : 0 }}>
                {count > 0 && <span className={`absolute bottom-full mb-1 text-xs font-semibold text-pink-200 tabular-nums ${index === 0 ? "left-0" : index === last ? "right-0" : "left-1/2 -translate-x-1/2"}`}>
                  {countFormat.format(count)}
                </span>}
              </div>
              <span aria-hidden="true" className={`pointer-events-none absolute -top-9 z-10 hidden whitespace-nowrap rounded-lg border border-white/10 bg-[#32183f] px-2.5 py-1.5 text-xs text-white shadow-lg group-hover:block group-focus-visible:block ${align}`}>
                {label}
              </span>
            </li>
          );
        })}
      </ul>
      <div aria-hidden="true" className="relative mt-2 h-5 text-[11px] text-slate-400">
        {[...ticks].map(index => days[index] && (
          <span key={index} className="absolute whitespace-nowrap" style={{
            left: `${((index + 0.5) / days.length) * 100}%`,
            transform: `translateX(-${last === 0 ? 50 : 100 * index / last}%)`,
          }}>{shortDateFormat.format(new Date(days[index].date))}</span>
        ))}
      </div>
    </section>
  );
}

export function AppointmentStatus({ statusCounts, statuses }) {
  return (
    <section className={panel} aria-labelledby="appointment-status-title">
      <h3 id="appointment-status-title" className="font-semibold">Appointment status</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3">
        {Object.entries(statuses).map(([status, label]) => (
          <div key={status} className={statusCounts[status] ? "rounded-xl border border-fuchsia-300/20 bg-fuchsia-400/[0.06] px-3 py-2" : "rounded-xl border border-white/[0.08] bg-white/[0.015] px-3 py-2"}>
            <dt className="flex items-center gap-2 text-xs font-medium text-slate-300"><span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${statusDots[status]}`} />{label}</dt>
            <dd className={`mt-1 text-lg font-semibold tabular-nums ${statusCounts[status] ? "text-white" : "text-slate-500"}`}>{countFormat.format(statusCounts[status])}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function AppointmentRows({ rows, pagination, query, statuses, onPage, onSort }) {
  const { page, pages, total, limit } = pagination;
  const created = query.basis === "created";
  const order = query.direction === "asc" ? "ascending" : "descending";
  return (
    <section className={panel} aria-labelledby="appointment-rows-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="appointment-rows-title" className="font-semibold">Appointment details</h3>
        <p className="text-sm text-gray-400" aria-live="polite">{
          rows.length ? `${(page - 1) * limit + 1}–${(page - 1) * limit + rows.length} of ${countFormat.format(total)}` : `${countFormat.format(total)} appointments`
        }</p>
      </div>
      {rows.length ? (
        <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable appointment details table">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-white/10 text-gray-300">
              <tr>
                {[
                  ["date", created ? "Created" : "Scheduled"],
                  ["startTime", "Start time"], [null, "Service"], [null, "Staff"], [null, "Channel"],
                  ["status", "Status"], ["price", "Booked price"], ["duration", "Duration"],
                ].map(([field, label]) => (
                  <th key={label} scope="col" className="whitespace-nowrap px-2 py-3 font-medium" aria-sort={field === query.sort ? order : undefined}>
                    {field ? (
                      <button type="button" className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-pink-400"
                        onClick={() => onSort(field, field === query.sort && query.direction === "asc" ? "desc" : "asc")}>
                        {label}{field === query.sort && <span aria-hidden="true"> {query.direction === "asc" ? "↑" : "↓"}</span>}
                      </button>
                    ) : label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-gray-200">
              {rows.map((row) => <tr key={row.appointmentId}>
                <td className="whitespace-nowrap px-2 py-3">{created
                  ? `${dateFormat.format(new Date(row.createdAt))} · ${timeFormat.format(new Date(row.createdAt))}`
                  : dateFormat.format(new Date(row.scheduledDay))}</td>
                <td className="whitespace-nowrap px-2 py-3">{row.startTime || "—"}</td>
                <td className="px-2 py-3">{row.serviceName || "Service unavailable"}</td>
                <td className="px-2 py-3">{row.staffName || "Unassigned or unavailable"}</td>
                <td className="px-2 py-3">{row.source === "public" ? "Public" : "Other or unknown"}</td>
                <td className="whitespace-nowrap px-2 py-3">{statuses[row.status]}</td>
                <td className="whitespace-nowrap px-2 py-3">{money(row.priceNpr)}</td>
                <td className="whitespace-nowrap px-2 py-3">{Number.isFinite(row.durationMinutes) ? `${row.durationMinutes} min` : "—"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      ) : <p className="mt-4 text-sm text-gray-400">No rows on this page. Select an earlier page.</p>}
      {(pages > 1 || page > 1) && (
        <nav className="mt-4 flex flex-wrap items-center justify-end gap-2" aria-label="Appointment report pages">
          <button type="button" className={button} disabled={page === 1} onClick={() => onPage(page > pages ? pages : page - 1)}>Previous</button>
          <span className="text-sm text-gray-400">Page {page} of {pages}</span>
          <button type="button" className={button} disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}

export default function AppointmentReport({ report, query, statuses, onPage, onSort }) {
  const { totals, statusCounts, daily, rows } = report.data;
  const { from, to } = report.range;
  const heading = query.basis === "created" ? "Grouped by booking created date" : "Grouped by scheduled date";
  const cards = [
    ["Appointments", countFormat.format(totals.appointments)],
    ["Completed", countFormat.format(totals.completed)],
    ["Completed appointment value", money(totals.completedAppointmentValueNpr)],
    ["Booked minutes", countFormat.format(totals.bookedMinutes)],
    ["Attendance rate", rate(totals.attendanceRate)],
    ["Cancellation rate", rate(totals.cancellationRate)],
  ];

  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-400">{heading} · {dateFormat.format(new Date(from))} to {dateFormat.format(new Date(to))}</p>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {cards.map(([label, value]) => (
          <div className={panel} key={label}>
            <dt className="text-sm text-gray-400">{label}</dt>
            <dd className="mt-1 break-words text-lg font-semibold tabular-nums text-white sm:text-2xl">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-gray-400">
        Attendance uses completed and no-show appointments. Cancellation also includes cancelled appointments.
        {query.status && " Both rates use all statuses for the other selected filters."}
      </p>
      {totals.malformedPublicHolds > 0 && (
        <p role="status" className="rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-200">
          {countFormat.format(totals.malformedPublicHolds)} pending public holds have missing or invalid expiry dates.
        </p>
      )}
      {totals.appointments === 0 ? (
        <p className={`${panel} text-sm text-gray-400`}>No appointments match this range and these filters.</p>
      ) : (
        <>
          <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <AppointmentTrend days={daily} basis={query.basis} />
            <AppointmentStatus statusCounts={statusCounts} statuses={statuses} />
          </div>
          <AppointmentRows rows={rows} pagination={report.pagination} query={query} statuses={statuses} onPage={onPage} onSort={onSort} />
        </>
      )}
    </div>
  );
}
