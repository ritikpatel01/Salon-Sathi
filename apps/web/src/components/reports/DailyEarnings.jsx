import CustomSelect from "../ui/CustomSelect.jsx";
import { useCallback, useMemo, useState } from "react";
import { paymentMethods } from "../paymentMethods.js";
import api from "../../api/axios.js";
import { useInventoryResource } from "../workflowResource.js";
import { ReportFeedback } from "./ReportRangeForm.jsx";

const numbers = new Intl.NumberFormat("en-NP", { maximumFractionDigits: 2 });
const dates = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Kathmandu" });
const money = value => "NPR " + numbers.format(value);
const dayLabel = date => dates.format(new Date(date));
const pageSize = 10;
const tableFrame = "mt-3 overflow-x-auto rounded-xl border border-white/10 [color-scheme:dark] [scrollbar-width:thin] [scrollbar-color:#594166_#160c20] focus-visible:outline-2 focus-visible:outline-fuchsia-300";
const tableHeader = "bg-[#23132f] text-xs font-medium text-slate-300 [&_th]:px-2 [&_th]:py-2.5 sm:[&_th]:px-3";
const tableBody = "divide-y divide-white/[0.06] text-slate-200 [&_td]:px-2 [&_td]:py-2 sm:[&_td]:px-3";
const button = "rounded-lg border border-white/10 bg-white/[0.025] px-3 py-2 text-xs font-medium text-fuchsia-100 transition enabled:hover:border-fuchsia-300/30 enabled:hover:bg-fuchsia-400/10 focus-visible:outline-2 focus-visible:outline-pink-300 disabled:opacity-40";
const field = "min-w-0 w-full rounded-lg border border-white/10 bg-[#10071a] px-3 py-2 text-sm text-white placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-pink-300";

function displayName(name) {
  return name?.trim().toLocaleLowerCase().replace(/(^|[\s'’-])(\p{L})/gu,
    (_, separator, letter) => separator + letter.toLocaleUpperCase()) || "";
}

function csvCell(value) {
  const text = String(value ?? "");
  // Quoting alone doesn't stop spreadsheet apps from evaluating user-entered formulas.
  const safe = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function exportCsv(rows) {
  const lines = [
    ["Date (Asia/Kathmandu)", "Time", "Customer", "Service", "Staff", "Booked amount (NPR)", "Status", "Payment Status", "Payment Method", "Amount Paid (NPR)"],
    ...rows.map(row => [row.date, row.time, displayName(row.customerName), row.serviceName,
      displayName(row.staffName), row.amount, row.status, row.paymentStatus === "paid" ? "Paid" : "Unpaid",
      paymentMethods[row.paymentMethod], row.amountPaid]),
  ];
  const csv = lines.map(line => line.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "salonsathi-completed-visits.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Pagination({ label, total, page, onChange }) {
  const offset = page * pageSize;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
      <span aria-live="polite" className="tabular-nums">
        {total ? `Showing ${offset + 1}–${Math.min(offset + pageSize, total)} of ${total}` : "0 results"}
      </span>
      <div className="flex gap-1.5">
        <button type="button" className={button} disabled={!page} onClick={() => onChange(page - 1)}>Prev</button>
        <button type="button" className={button} disabled={offset + pageSize >= total} onClick={() => onChange(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

const isActive = day => day.completedAppointmentsCount > 0 || day.totalEarned > 0;

function Breakdown({ days, selectedDay, onSelect }) {
  const [hideEmpty, setHideEmpty] = useState(true);
  const [page, setPage] = useState(0);
  const visible = days.filter(day => !hideEmpty || isActive(day)).reverse();

  function changeVisibility(hide) {
    setHideEmpty(hide);
    const selected = days.find(day => day.date === selectedDay);
    if (hide && selected && !isActive(selected)) onSelect("");
    setPage(0);
  }

  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">Daily breakdown</h4>
        <div role="group" aria-label="Day visibility" className="flex rounded-full border border-white/10 bg-black/15 p-1">
          {[true, false].map(hide => (
            <button type="button" key={String(hide)} aria-pressed={hideEmpty === hide} onClick={() => changeVisibility(hide)}
              className="rounded-full px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:text-white focus-visible:outline-2 focus-visible:outline-pink-300 aria-pressed:bg-fuchsia-400/15 aria-pressed:text-pink-100">
              {hide ? "Hide empty days" : "Show all days"}
            </button>
          ))}
        </div>
      </div>
      {visible.length ? (
        <>
          <p className="mt-1 text-xs text-slate-400">Select a day to view its visits below.</p>
          <div className={tableFrame} tabIndex={0} role="region" aria-label="Daily breakdown">
            <table className="w-full text-right text-xs tabular-nums sm:text-sm">
              <thead className={tableHeader}>
                <tr><th className="text-left">Date</th><th>Customers</th><th>Completed Visits</th><th>Booked (NPR)</th><th>Verified (NPR)</th></tr>
              </thead>
              <tbody className={tableBody}>
                {visible.slice(page * pageSize, (page + 1) * pageSize).map(day => (
                  <tr key={day.date} onClick={() => onSelect(day.date)}
                    className={`cursor-pointer transition hover:bg-white/5 ${selectedDay === day.date ? "bg-fuchsia-400/10" : ""}`}>
                    <th scope="row" className="text-left font-medium">
                      <button type="button" aria-pressed={selectedDay === day.date}
                        className="whitespace-nowrap rounded-md px-2 py-2 text-pink-200 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pink-300 sm:px-3">
                        {dayLabel(day.date)}
                      </button>
                    </th>
                    <td>{numbers.format(day.customersCount)}</td>
                    <td>{numbers.format(day.completedAppointmentsCount)}</td>
                    <td className="whitespace-nowrap font-medium text-white">{money(day.totalEarned)}</td>
                    <td className="whitespace-nowrap text-emerald-200">{money(day.verifiedPaidTotal ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visible.length > pageSize && <div className="mt-2">
            <Pagination label="Daily breakdown pages" total={visible.length} page={page} onChange={setPage} />
          </div>}
        </>
      ) : (
        <p className="mt-3 rounded-xl border border-dashed border-white/10 p-5 text-center text-sm text-slate-300">
          No completed appointments in this date range.
        </p>
      )}
    </div>
  );
}

function Ledger({ records, selectedDay, onResetDay, page, setPage }) {
  const [search, setSearch] = useState("");
  const [staff, setStaff] = useState("");
  const [status, setStatus] = useState("");
  const [method, setMethod] = useState("");
  const staffNames = useMemo(() => [...new Set(records.map(row => displayName(row.staffName)).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b)), [records]);
  const rows = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return records.filter(row =>
      (!status || (row.paymentStatus ?? "unpaid") === status) &&
      (!method || row.paymentMethod === method) &&
      (!selectedDay || row.date === selectedDay) &&
      (!staff || displayName(row.staffName) === staff) &&
      (!query || [row.customerName, row.serviceName, row.staffName].some(name => name?.toLocaleLowerCase().includes(query))));
  }, [records, selectedDay, staff, search, status, method]);

  return (
    <div className="mt-6 space-y-3 border-t border-white/[0.08] pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="font-semibold">Completed records</h4>
          {selectedDay && <span className="rounded-full bg-fuchsia-400/10 px-2.5 py-1 text-xs text-pink-200">{dayLabel(selectedDay)}</span>}
        </div>
        {selectedDay && <div role="group" aria-label="Reset ledger date"><button type="button" className={button} onClick={onResetDay}>Show all days</button></div>}
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]">
        <input type="search" aria-label="Search completed records" placeholder="Search customer, service, or staff..."
          className={`${field} col-span-2 sm:col-span-4 xl:col-span-1`} value={search}
          onChange={event => { setSearch(event.target.value); setPage(0); }} />
        <CustomSelect aria-label="Filter by staff" className={field} value={staff}
          onChange={event => { setStaff(event.target.value); setPage(0); }}>
          <option value="">All staff</option>
          {staffNames.map(name => <option key={name}>{name}</option>)}
        </CustomSelect>
        <CustomSelect aria-label="Payment status" className={field} value={status}
          onChange={event => { setStatus(event.target.value); setPage(0); }}>
          <option value="">All payments</option><option value="paid">Paid</option><option value="unpaid">Unpaid</option>
        </CustomSelect>
        <CustomSelect aria-label="Method" className={field} value={method}
          onChange={event => { setMethod(event.target.value); setPage(0); }}>
          <option value="">All methods</option>
          {Object.entries(paymentMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </CustomSelect>
        <button type="button" className={`${button} inline-flex items-center justify-center gap-2`}
          disabled={!rows.length} onClick={() => exportCsv(rows)} title="Download all matching visits across pages">
          <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
          </svg>
          Export CSV
        </button>
      </div>
      <Pagination label="Completed record pages" total={rows.length} page={page} onChange={setPage} />
      {rows.length ? (
        <div className={tableFrame} tabIndex={0} role="region" aria-label="Completed visits ledger">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className={tableHeader}>
              <tr><th>Date &amp; Time</th><th>Customer</th><th>Service</th><th>Staff</th><th className="text-right">Booked (NPR)</th><th>Status</th>
                <th>Payment Status</th><th>Payment Method</th><th className="text-right">Amount Paid (NPR)</th></tr>
            </thead>
            <tbody className={tableBody}>
              {rows.slice(page * pageSize, (page + 1) * pageSize).map(row => (
                <tr key={row.id} className="transition hover:bg-white/[0.025]">
                  <td className="whitespace-nowrap">{dayLabel(row.date)}<span className="block text-xs text-slate-400">{row.time}</span></td>
                  <td className="[overflow-wrap:anywhere]">{displayName(row.customerName) || "Name unavailable"}</td>
                  <td className="[overflow-wrap:anywhere]">{row.serviceName || "Service unavailable"}</td>
                  <td className="[overflow-wrap:anywhere]">{displayName(row.staffName) || "Unassigned or unavailable"}</td>
                  <td className="whitespace-nowrap text-right font-medium tabular-nums">{money(row.amount)}</td>
                  <td><span className="rounded-full border border-emerald-300/15 bg-emerald-400/10 px-2.5 py-1 text-xs text-emerald-200 capitalize">{row.status}</span></td>
                  <td className="whitespace-nowrap text-xs">{row.paymentStatus === "paid"
                    ? <span className="rounded-full bg-emerald-400/10 px-2 py-1 text-emerald-200">Payment verified</span>
                    : <span className="rounded-full bg-amber-400/10 px-2 py-1 text-amber-200">Unpaid</span>}</td>
                  <td>{row.paymentMethod ? <span className="whitespace-nowrap rounded-full bg-violet-400/10 px-2 py-1 text-xs text-violet-200">{paymentMethods[row.paymentMethod]}</span> : "—"}</td>
                  <td className="whitespace-nowrap text-right tabular-nums">{row.amountPaid == null ? "—" : money(row.amountPaid)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="py-4 text-center text-sm text-slate-400">
        {search || staff || status || method ? "No visits match these filters." : "No completed visits on this day."}
      </p>}
    </div>
  );
}

export function EarningsContent({ report }) {
  const [selectedDay, setSelectedDay] = useState("");
  const { summary, dailyBreakdown, records, todayVerifiedPaidTotal, unidentifiedVisits } = report;
  const [ledgerPage, setLedgerPage] = useState(0);
  function selectDay(date) {
    setSelectedDay(date);
    setLedgerPage(0);
  }
  const verified = summary.verifiedPaidTotal ?? 0;
  const average = dailyBreakdown.length ? verified / dailyBreakdown.length : 0;
  const metrics = [
    ["Today’s Earnings (NPR)", money(todayVerifiedPaidTotal ?? 0)],
    ["Verified paid (selected range)", money(verified)],
    ["Customers Served", numbers.format(summary.totalCustomersServed)],
    ["Avg. Earning / Day", money(average)],
  ];

  return (
    <>
      <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-white/[0.08] bg-linear-to-br from-violet-400/[0.08] to-fuchsia-400/[0.02] p-4">
            <dt className="text-sm text-slate-300">{label}</dt>
            <dd className="text-xl font-semibold text-white tabular-nums [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-5 text-slate-400">
        <span className="block text-sm text-slate-200">
          Booked {money(summary.bookedTotal ?? summary.totalEarned)} · <span className="text-amber-200">{summary.unpaidCount ?? records.length} unpaid visits</span>
        </span>
        Customers are counted once per day and once across the range. The daily average includes every selected calendar day.
        {unidentifiedVisits > 0 && ` Visits without a customer ID contribute to earnings only (${unidentifiedVisits}).`}
      </p>

      <Breakdown days={dailyBreakdown} selectedDay={selectedDay} onSelect={selectDay} />
      {records.length > 0 && <Ledger records={records} selectedDay={selectedDay} onResetDay={() => selectDay("")}
        page={ledgerPage} setPage={setLedgerPage} />}
    </>
  );
}

export default function DailyEarnings({ from, to }) {
  const load = useCallback(signal => api.get("/reports/daily-earnings", { params: { from, to }, signal }), [from, to]);
  const report = useInventoryResource(load);
  return (
    <section aria-labelledby="daily-earnings-heading" className="min-w-0 rounded-2xl border border-white/10 bg-[#13091d] p-4 sm:p-5">
      <h3 id="daily-earnings-heading" className="text-lg font-semibold">Daily Earnings &amp; Customer Summary</h3>
      <p className="mt-2 mb-4 text-sm leading-6 text-slate-300">
        Earnings include owner-recorded payments for completed visits, grouped by appointment date in Asia/Kathmandu.
      </p>
      <ReportFeedback report={report} />
      {report.status === "success" && <EarningsContent key={from + to} report={report.data} />}
    </section>
  );
}
