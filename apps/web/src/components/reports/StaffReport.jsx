const panel = "min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5";
const button = "rounded-lg border border-white/15 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-pink-400 disabled:opacity-40";
const numberFormat = new Intl.NumberFormat("en-NP", { maximumFractionDigits: 2 });
const currencyFormat = new Intl.NumberFormat("en-NP", { style: "currency", currency: "NPR", currencyDisplay: "code", minimumFractionDigits: 0 });
const formatValue = (value, currency) => value == null ? "—" : (currency ? currencyFormat : numberFormat).format(value);

export function MetricCards({ items, icons }) {
  return (
    <dl className={icons ? "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" : "grid grid-cols-2 gap-3 lg:grid-cols-3"}>
      {items.map(([label, value, currency], index) => (
        <div key={label} className={icons
          ? `${panel} flex flex-col justify-between gap-3 bg-linear-to-br from-violet-400/[0.055] to-transparent transition duration-200 hover:border-fuchsia-300/30 hover:shadow-[0_6px_28px_rgba(192,38,211,0.12)]`
          : panel}>
          <dt className={icons ? "flex items-start justify-between gap-2 text-sm font-medium text-slate-300" : "text-sm text-gray-400"}>
            {label}
            {icons && <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"
              className="size-9 shrink-0 rounded-xl border border-fuchsia-300/10 bg-fuchsia-400/[0.08] p-2 text-fuchsia-200">
              <path d={icons[index]} />
            </svg>}
          </dt>
          <dd className="mt-1 break-words text-lg font-semibold tabular-nums text-white sm:text-2xl">{formatValue(value, currency)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PerformanceReport({ report, query, onPage, onSort, label, columns, status }) {
  const { totals, rows } = report.data;
  const { total, pages, page } = report.pagination;
  const headings = [["name", label], ...columns];
  return (
    <div className="space-y-5">
      <MetricCards items={columns.filter(([, , , isText]) => !isText)
        .map(([key, title, currency]) => [title, totals[key], currency])} />
      <p className="text-sm text-gray-400">Scheduled counts include all statuses. Booked minutes exclude cancelled appointments and expired holds.</p>
      <section className={panel} aria-label={`${label} results`}>
        {rows.length === 0 ? <p className="text-sm text-gray-400">{total ? "There are no results on this page." : "No appointments match these filters."}</p> : (
          <div className="overflow-x-auto" role="region" aria-label={`Scrollable ${label.toLowerCase()} results`} tabIndex={0}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/10 text-gray-300">
                <tr>{headings.map(([key, title]) => (
                  <th key={key} scope="col" className="whitespace-nowrap px-3 py-3 font-medium"
                    aria-sort={query.sort === key ? (query.direction === "asc" ? "ascending" : "descending") : undefined}>
                    <button type="button" className="hover:underline focus-visible:outline-2 focus-visible:outline-pink-400"
                      onClick={() => onSort(key, query.sort === key && query.direction === "asc" ? "desc" : "asc")}>
                      {title}{query.sort === key && <span aria-hidden="true"> {query.direction === "asc" ? "↑" : "↓"}</span>}
                    </button>
                  </th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-gray-200">
                {rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="whitespace-nowrap px-3 py-3 font-medium text-white">
                      {row.name}{status(row) && <span className="ml-2 text-xs text-gray-400">{status(row)}</span>}
                    </th>
                    {columns.map(([key, , currency, isText]) => (
                      <td key={key} className="whitespace-nowrap px-3 py-3 tabular-nums">{isText ? row[key] ?? "—" : formatValue(row[key], currency)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(pages > 1 || page > 1) && (
          <nav className="mt-4 flex flex-wrap items-center justify-end gap-2" aria-label={`${label} report pages`}>
            <button type="button" className={button} disabled={page <= 1} onClick={() => onPage(Math.max(1, Math.min(pages, page - 1)))}>Previous</button>
            <span className="text-sm text-gray-400">Page {page} of {pages}</span>
            <button type="button" className={button} disabled={page >= pages || page >= 10000} onClick={() => onPage(page + 1)}>Next</button>
          </nav>
        )}
      </section>
    </div>
  );
}

const columns = [
  ["scheduled", "Scheduled appointments"], ["completed", "Completed appointments"], ["noShow", "No-shows"],
  ["bookedMinutes", "Booked minutes"], ["completedBookedMinutes", "Completed booked minutes"],
  ["completedAppointmentValueNpr", "Completed appointment value", true],
];
const staffStatus = (row) => row.staffStatus === "inactive" ? "Inactive" : null;

export default function StaffReport(props) {
  return <PerformanceReport {...props} label="Staff" columns={columns} status={staffStatus} />;
}
