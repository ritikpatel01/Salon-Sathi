import { useCallback, useRef, useState } from "react";
import api, { ensureCsrfToken } from "../api/axios.js";
import { useInventoryResource, workflowErrorText } from "./workflowResource.js";
import CustomSelect from "./ui/CustomSelect.jsx";

const inputStyle = "rounded-xl border border-white/10 bg-[#100718] px-3 py-2.5 text-sm text-white outline-none placeholder:text-gray-500 focus-visible:ring-2 focus-visible:ring-fuchsia-400";
const field = `mt-2 block w-full ${inputStyle}`;
const button = "rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-gray-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-fuchsia-400 disabled:opacity-45";
const primary = "rounded-xl bg-fuchsia-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-fuchsia-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fuchsia-400 disabled:opacity-50";
const panel = "rounded-2xl border border-white/10 bg-[#13091d]";
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Kathmandu" });
const formatDate = (value) => value && Number.isFinite(new Date(value).getTime()) ? dateFormat.format(new Date(value)) : "—";
const formatStatus = (status) => status === "noShow" ? "No show" : status;

function Status({ value }) {
  const color = {
    active: "bg-emerald-400/12 text-emerald-200", completed: "bg-emerald-400/12 text-emerald-200",
    pending: "bg-amber-400/12 text-amber-200", confirmed: "bg-sky-400/12 text-sky-200",
    cancelled: "bg-rose-400/12 text-rose-200",
  }[value] || "bg-white/10 text-gray-300";
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ${color}`}>{formatStatus(value)}</span>;
}

function Metrics({ items }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className={`${panel} border-t-fuchsia-400/40 px-5 py-4`}>
          <dt className="text-sm text-gray-400">{label}</dt>
          <dd className="mt-2 text-3xl font-semibold tabular-nums text-white">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

function LoadState({ resource, label }) {
  if (resource.status === "error") return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/25 bg-rose-500/10 p-4 text-sm text-rose-200">
      <p role="alert">{workflowErrorText(resource.error)}</p>
      <button type="button" className={button} onClick={resource.refresh}>Retry</button>
    </div>
  );
  return <p className="p-6 text-sm text-gray-400" role="status">Loading {label}…</p>;
}

function Pagination({ pagination, setPage }) {
  if (!pagination || (pagination.page === 1 && pagination.pages <= 1)) return null;
  const { page, pages } = pagination;
  const pageAvailable = page <= pages;
  return (
    <nav aria-label="Results pages" className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 p-4">
      <p className="text-sm text-gray-400">{pageAvailable ? `Page ${page} of ${pages}` : "This page is no longer available."}</p>
      <div className="flex gap-2">
        <button type="button" className={button} disabled={page <= 1} onClick={() => setPage(pageAvailable ? page - 1 : Math.max(1, pages))}>Previous</button>
        <button type="button" className={button} disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

function CustomerEditor({ customer, onCancel, onSave }) {
  const [form, setForm] = useState({
    name: customer?.name || "", email: customer?.email || "", phone: customer?.phone || "", status: customer?.status || "active",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    if (inFlight.current) return;
    const body = { ...form, name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() };
    if (!body.name || (!body.email && !body.phone)) {
      setError("Enter a name and at least one contact method.");
      return;
    }
    if (customer && body.status !== customer.status && !window.confirm(
      body.status === "inactive"
        ? "Mark this customer inactive? They will be removed from the owner’s booking picker. Existing appointments and customer login will stay available."
        : "Reactivate this customer and make them available in the owner’s booking picker?",
    )) return;
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await ensureCsrfToken();
      const { data } = customer ? await api.patch(`/customers/${customer._id}`, body) : await api.post("/customers", body);
      onSave(data.customer, customer ? "Customer updated." : "Customer added.");
    } catch (requestError) {
      setError(workflowErrorText(requestError));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} autoComplete="off" className={`${panel} max-w-3xl p-5 sm:p-7`} aria-labelledby="customer-editor-title">
      <h2 id="customer-editor-title" className="text-xl font-semibold">{customer ? "Edit customer" : "Add customer"}</h2>
      <p className="mt-1 text-sm text-gray-400">Enter an email address or phone number to identify this customer.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="text-sm text-gray-300">Full name
          <input name="name" autoComplete="new-password" value={form.name} onChange={change} required maxLength={100} className={field} />
        </label>
        <label className="text-sm text-gray-300">Status
          <CustomSelect name="status" aria-label="Status" value={form.status} onChange={change} className={field}>
            <option value="active">Active</option><option value="inactive">Inactive</option>
          </CustomSelect>
        </label>
        <label className="text-sm text-gray-300">Email
          <input name="email" type="email" autoComplete="new-password" value={form.email} onChange={change} className={field} />
        </label>
        <label className="text-sm text-gray-300">Phone
          <input name="phone" type="tel" autoComplete="new-password" value={form.phone} maxLength={32} onChange={change} className={field} />
        </label>
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-rose-200">{error}</p>}
      <div className="mt-6 flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className={primary}>{saving ? "Saving…" : customer ? "Save changes" : "Add customer"}</button>
        <button type="button" disabled={saving} onClick={onCancel} className={button}>Cancel</button>
      </div>
    </form>
  );
}

function CustomerProfile({ id, onBack, onEdit }) {
  const [page, setPage] = useState(1);
  const [period, setPeriod] = useState("all");
  const loadProfile = useCallback((signal) => api.get(`/customers/${id}`, { signal }), [id]);
  const loadHistory = useCallback((signal) => api.get(`/customers/${id}/appointments`, { signal, params: { page, limit: 10, period } }), [id, page, period]);
  const profile = useInventoryResource(loadProfile);
  const history = useInventoryResource(loadHistory);
  const { customer, statistics } = profile.data || {};

  return (
    <div className="space-y-4">
      <button type="button" onClick={onBack} className={button}>← Customers</button>
      {profile.status !== "success" ? <LoadState resource={profile} label="customer profile" /> : (
        <>
          <div className={`${panel} p-5 sm:p-7`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <h2 className="break-words text-2xl font-semibold">{customer.name}</h2>
                <Status value={customer.status} />
              </div>
              <button type="button" onClick={() => onEdit(customer)} className={button}>Edit customer</button>
            </div>
            <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Email", customer.email], ["Phone", customer.phone],
                ["Registration date", formatDate(customer.registeredAt)],
                ["Last visit", statistics.lastVisit ? `${formatDate(statistics.lastVisit.appointmentDate)} · ${statistics.lastVisit.startTime}` : "—"],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-gray-400">{label}</dt>
                  <dd className="mt-1 break-words text-gray-100">{value || "—"}</dd>
                </div>
              ))}
            </dl>
          </div>
          <Metrics items={[
            ["Total appointments", statistics.totalAppointments],
            ["Completed appointments", statistics.completedAppointments],
            ["Upcoming appointments", statistics.upcomingAppointments],
          ]} />
          <section className={panel} aria-labelledby="customer-history-title">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-5">
              <h3 id="customer-history-title" className="text-lg font-semibold">Appointment history</h3>
              <label className="flex items-center gap-2 text-sm text-gray-300">Show
                <CustomSelect className={inputStyle} value={period} onChange={(event) => { setPeriod(event.target.value); setPage(1); }}>
                  <option value="all">All appointments</option><option value="upcoming">Upcoming</option>
                </CustomSelect>
              </label>
            </div>
            {history.status !== "success" ? <LoadState resource={history} label="appointment history" /> : (
              <>
                {history.data.appointments.length ? (
                  <ul className="divide-y divide-white/10">
                    {history.data.appointments.map((appointment) => (
                      <li key={appointment._id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
                        <div><p className="font-medium text-gray-100">{appointment.service?.name || "Service unavailable"}</p>
                          <p className="mt-1 text-gray-400">{formatDate(appointment.appointmentDate)} · {appointment.startTime}</p></div>
                        <Status value={appointment.status} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="p-5 text-sm text-gray-400">{period === "upcoming" ? "No upcoming appointments." : "No appointments recorded for this customer."}</p>}
                <Pagination pagination={history.data.pagination} setPage={setPage} />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default function CustomerManagement() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState({ search: "", status: "all", page: 1, limit: 20 });
  const [selected, setSelected] = useState(null);
  const [editor, setEditor] = useState(null);
  const [notice, setNotice] = useState("");
  const loadDirectory = useCallback((signal) => api.get("/customers", { params: query, signal }), [query]);
  const directory = useInventoryResource(loadDirectory);
  const summary = directory.data?.summary;
  const setPage = (page) => setQuery((current) => ({ ...current, page }));
  const onSave = (customer, message) => {
    setEditor(null);
    setSelected(customer._id);
    setNotice(message);
    directory.refresh();
  };

  return (
    <section aria-label="Customer management" className="space-y-4">
      {notice && <p role="status" className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-3 text-sm text-emerald-200">{notice}</p>}
      {editor ? <CustomerEditor customer={editor.customer} onSave={onSave} onCancel={() => setEditor(null)} /> : selected ? (
        <CustomerProfile key={selected} id={selected} onBack={() => { setSelected(null); setNotice(""); }} onEdit={(customer) => { setNotice(""); setEditor({ customer }); }} />
      ) : (
        <>
          <Metrics items={[["Total customers", summary?.total], ["Active customers", summary?.active], ["Inactive customers", summary?.inactive]]} />
          <div className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4 sm:p-5">
              <h2 className="text-lg font-semibold">Customer directory</h2>
              <button type="button" className={primary} onClick={() => setEditor({})}>Add customer</button>
            </div>
            <form className="flex flex-wrap items-end gap-3 p-4 sm:p-5" onSubmit={(event) => {
              event.preventDefault();
              setQuery((current) => ({ ...current, search: input.trim(), page: 1 }));
            }}>
              <label className="min-w-0 flex-1 basis-48 text-sm text-gray-300">Search customers
                <input type="search" maxLength={320} value={input} onChange={(event) => setInput(event.target.value)} className={field} placeholder="Name, email, or phone" />
              </label>
              <label className="min-w-32 text-sm text-gray-300">Status
                <CustomSelect className={field} value={query.status} onChange={(event) => setQuery((current) => ({ ...current, status: event.target.value, page: 1 }))}>
                  <option value="all">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
                </CustomSelect>
              </label>
              <button type="submit" className={button}>Search</button>
              {(query.search || query.status !== "all") && <button type="button" className={button} onClick={() => {
                setInput("");
                setQuery((current) => ({ ...current, search: "", status: "all", page: 1 }));
              }}>Clear filters</button>}
            </form>
            {directory.status !== "success" ? <div className="p-4"><LoadState resource={directory} label="customers" /></div> : (
              <>
                {directory.data.customers.length ? (
                  <ul className="divide-y divide-white/10 border-t border-white/10" aria-label="Customers">
                    {directory.data.customers.map((customer) => (
                      <li key={customer._id} className="grid min-w-0 gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4 sm:px-5">
                        <div className="min-w-0">
                          <p className="break-words font-medium">{customer.name}</p>
                          <p className="break-all text-sm text-gray-400">{customer.email || "No email"}</p>
                        </div>
                        <span className="break-words text-sm text-gray-400">{customer.phone || "No phone"}</span>
                        <div><Status value={customer.status} /></div>
                        <button type="button" className={`${button} justify-self-start`} aria-label={`View profile for ${customer.name}`} onClick={() => setSelected(customer._id)}>View profile</button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="p-6 text-sm text-gray-400">{query.search || query.status !== "all" ? "No customers match your filters." : "No customers yet. Add a customer to start your directory."}</p>}
                <Pagination pagination={directory.data.pagination} setPage={setPage} />
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
